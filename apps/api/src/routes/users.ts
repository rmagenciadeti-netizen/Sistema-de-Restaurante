import { Router } from 'express';
import { Prisma, UserRole, UserStatus } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { MANAGEMENT_ROLES, requireRoles } from '../lib/permissions';
import { actorFrom, outranks, recordChanges } from '../lib/access/authority';
import type { ChangeEntry } from '../lib/access/authority';
import { resolveAssignment, unitScopeProblem } from '../lib/access/assignment';
import type { AssignableGroup } from '../lib/access/assignment';
import { bumpAccessVersion } from '../lib/access/groups';
import { accessForUser, snapshotOf } from '../lib/access/resolve';
import { invalidateSnapshot } from '../lib/access/snapshot';
import type { GroupData } from '../lib/access/effective';
import { AccessError, guard } from '../lib/access/http';

export const userRoutes = Router();
// The central policy (lib/access) decides who may call each route; the role list is the previous default (see lib/permissions.ts).
userRoutes.use(requireAuth, requireTenant, requireRoles(...MANAGEMENT_ROLES));

const STAFF_ROLES = Object.values(UserRole).filter(role => role !== UserRole.MASTER_ADMIN);
const publicFields = {
  id: true, name: true, username: true, email: true, role: true, status: true, unitId: true, employeeId: true, commissionPercent: true, createdAt: true, lastAccessAt: true, permissionGroupId: true,
  permissionGroup: { select: { id: true, name: true, color: true, icon: true, fullAccess: true, active: true } }, _count: { select: { permissionOverrides: true } },
} satisfies Prisma.UserSelect;
type PublicUser = Prisma.UserGetPayload<{ select: typeof publicFields }>;
const present = ({ _count, ...user }: PublicUser) => ({ ...user, overrideCount: _count.permissionOverrides });
const username = z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9._-]+$/).transform(value => value.toLowerCase());
const roleSchema = z.enum(STAFF_ROLES as [UserRole, ...UserRole[]]);

const createSchema = z.object({
  name: z.string().min(2).max(160),
  username: username.optional(),
  email: z.string().email().transform(value => value.toLowerCase()),
  password: z.string().min(10).max(200),
  role: roleSchema.optional(),
  permissionGroupId: z.string().uuid().nullable().optional(),
  unitId: z.string().uuid().nullable().optional(),
  employeeId: z.string().uuid().nullable().optional(),
  commissionPercent: z.number().min(0).max(100).optional(),
});
const updateSchema = z.object({ name: z.string().min(2).max(160), username, role: roleSchema, permissionGroupId: z.string().uuid().nullable(), status: z.nativeEnum(UserStatus), unitId: z.string().uuid().nullable(), employeeId: z.string().uuid().nullable(), commissionPercent: z.number().min(0).max(100), password: z.string().min(10).max(200) }).partial();

type Snapshot = Awaited<ReturnType<typeof snapshotOf>>;
const assignable = (group: GroupData): AssignableGroup => ({ id: group.id, fullAccess: group.fullAccess, active: group.active, baseRole: group.baseRole });
const standardMap = (snapshot: Snapshot) => new Map([...snapshot.systemByKey].map(([key, id]) => [key, assignable(snapshot.groups.get(id)!)] as const));
const groupMap = (snapshot: Snapshot) => new Map([...snapshot.groups].map(([id, group]) => [id, assignable(group)] as const));

// Another active user keeps full access (the restaurant must never be left without an administrator).
async function otherActiveAdmins(tenantId: string, exceptUserId: string, db: Prisma.TransactionClient | typeof prisma = prisma) {
  return db.user.count({ where: { tenantId, status: UserStatus.ACTIVE, id: { not: exceptUserId }, OR: [{ permissionGroup: { fullAccess: true, active: true } }, { permissionGroupId: null, role: UserRole.ADMIN }] } });
}

const lastAdmin = (message: string) => new AccessError(409, 'LAST_ADMIN', message);
// Decisions that would leave a restaurant without an active administrator are taken one at a time per restaurant (transaction-scoped advisory lock), so two
// administrators deactivating each other at the same moment cannot both succeed.
async function guardLastAdmin(tx: Prisma.TransactionClient, tenantId: string, userId: string, message: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'rm-admins:' + tenantId}))`;
  if (await otherActiveAdmins(tenantId, userId, tx) === 0) throw lastAdmin(message);
}

userRoutes.get('/', guard(async (req, res) => {
  const tenantId = req.auth!.tenantId!;
  const query = z.object({
    search: z.string().trim().max(100).optional(), status: z.nativeEnum(UserStatus).optional(), groupId: z.string().uuid().optional(), unitId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).max(10000).default(1), pageSize: z.coerce.number().int().min(1).max(500).default(200),
  }).safeParse(req.query);
  if (!query.success) throw new AccessError(400, 'VALIDATION', 'Filtros inválidos.');
  const { search, status, groupId, unitId, page, pageSize } = query.data;
  const where: Prisma.UserWhereInput = {
    tenantId, ...(req.auth!.unitId ? { unitId: req.auth!.unitId } : unitId ? { unitId } : {}), ...(status ? { status } : {}), ...(groupId ? { permissionGroupId: groupId } : {}),
    ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }, { username: { contains: search, mode: 'insensitive' } }] } : {}),
  };
  const [rows, total] = await Promise.all([prisma.user.findMany({ where, select: publicFields, orderBy: { name: 'asc' }, skip: (page - 1) * pageSize, take: pageSize }), prisma.user.count({ where })]);
  res.json({ items: rows.map(present), total, page, pageSize });
}));

userRoutes.get('/:id', guard(async (req, res) => {
  const user = await prisma.user.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId!, ...(req.auth!.unitId ? { unitId: req.auth!.unitId } : {}) }, select: publicFields });
  if (!user) throw new AccessError(404, 'USER_NOT_FOUND', 'User not found');
  res.json(present(user));
}));

userRoutes.post('/', guard(async (req, res) => {
  const parsed = createSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
  const tenantId = req.auth!.tenantId!; const actor = actorFrom(req); const access = req.auth!.access!;
  const snapshot = await snapshotOf(tenantId);
  const assignment = resolveAssignment({ role: parsed.data.role, groupId: parsed.data.permissionGroupId, groups: groupMap(snapshot), standardByRole: standardMap(snapshot) });
  if (!assignment.ok) throw new AccessError(400, assignment.code, assignment.message);
  const group = assignment.groupId ? snapshot.groups.get(assignment.groupId) ?? null : null;
  if (group && !access.fullAccess && !outranks(access, { fullAccess: group.fullAccess, permissions: group.grants })) return res.status(403).json({ message: 'Only administrators can grant this role', code: 'ESCALATION' });
  const unitId = parsed.data.unitId === undefined ? req.auth!.unitId : parsed.data.unitId;
  if (req.auth!.unitId && unitId !== req.auth!.unitId) return res.status(403).json({ message: 'Unit access denied' });
  if (unitId && !await prisma.unit.findFirst({ where: { id: unitId, tenantId } })) return res.status(400).json({ message: 'Unit does not belong to this tenant' });
  if (group) { const problem = unitScopeProblem(group, { unitId }); if (problem) throw new AccessError(400, 'GROUP_UNIT_CONFLICT', problem); }
  if (parsed.data.employeeId && !await prisma.employee.findFirst({ where: { id: parsed.data.employeeId, tenantId, status: 'ACTIVE', ...(req.auth!.unitId ? { unitId: req.auth!.unitId } : {}) } })) return res.status(400).json({ message: 'Active employee not found in your scope' });
  const license = await prisma.tenantLicense.findUnique({ where: { tenantId }, select: { maxUsers: true } });
  if (license?.maxUsers != null && await prisma.user.count({ where: { tenantId, status: 'ACTIVE' } }) >= license.maxUsers) return res.status(403).json({ message: 'License user limit reached' });
  if (await prisma.user.findUnique({ where: { email: parsed.data.email }, select: { id: true } })) return res.status(409).json({ message: 'E-mail já cadastrado' });
  const { password, role: _role, permissionGroupId: _group, ...data } = parsed.data;
  const passwordHash = await bcrypt.hash(password, 12);
  try {
    const user = await prisma.$transaction(async tx => {
      const created = await tx.user.create({ data: { ...data, unitId, tenantId, passwordHash, role: assignment.role, permissionGroupId: assignment.groupId }, select: publicFields });
      await tx.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'USER_CREATED', entityType: 'User', entityId: created.id, metadata: { role: created.role, employeeId: created.employeeId, groupId: assignment.groupId } } });
      await bumpAccessVersion(tx, tenantId);
      await recordChanges(tx, actor, [{ targetType: 'USER', targetId: created.id, targetName: created.name, action: 'USER_CREATED', field: 'group', newValue: group?.name ?? null }], { action: 'USER_ACCESS_GRANTED', entityType: 'User', entityId: created.id, metadata: { group: group?.name ?? null, role: created.role } });
      return created;
    });
    invalidateSnapshot(tenantId);
    return res.status(201).json(present(user));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return res.status(409).json({ message: 'E-mail, nome de usuário ou funcionário já vinculado a outro usuário' });
    throw error;
  }
}));

userRoutes.patch('/:id', guard(async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
  const tenantId = req.auth!.tenantId!; const actor = actorFrom(req); const access = req.auth!.access!;
  const current = await prisma.user.findFirst({ where: { id: req.params.id, tenantId, ...(req.auth!.unitId ? { unitId: req.auth!.unitId } : {}) } }); if (!current) return res.status(404).json({ message: 'User not found' });
  if (current.id === req.auth!.userId && (parsed.data.role || parsed.data.status || parsed.data.unitId !== undefined || parsed.data.permissionGroupId !== undefined)) return res.status(409).json({ message: 'You cannot change your own role, status or unit' });
  const snapshot = await snapshotOf(tenantId);
  const targetAccess = accessForUser(snapshot, current);
  if (!access.fullAccess && !outranks(access, targetAccess)) return res.status(403).json({ message: 'Only administrators can change this account', code: 'OUTRANKED' });
  const currentGroup = snapshot.groups.get(current.permissionGroupId ?? snapshot.systemByKey.get(current.role) ?? '') ?? null;
  const changesProfile = parsed.data.role !== undefined || parsed.data.permissionGroupId !== undefined;
  const assignment = changesProfile
    ? resolveAssignment({ current: { role: current.role, group: currentGroup ? { ...assignable(currentGroup), systemKey: currentGroup.systemKey } : null }, role: parsed.data.role, groupId: parsed.data.permissionGroupId, groups: groupMap(snapshot), standardByRole: standardMap(snapshot) })
    : null;
  if (assignment && !assignment.ok) throw new AccessError(400, assignment.code, assignment.message);
  const resolved = assignment?.ok ? assignment : null;
  const nextGroup = resolved ? (resolved.groupId ? snapshot.groups.get(resolved.groupId) ?? null : null) : currentGroup;
  const groupChanged = Boolean(resolved) && resolved!.groupId !== (currentGroup?.id ?? null);
  const roleChanged = Boolean(resolved) && resolved!.role !== current.role;
  if (groupChanged && nextGroup && !access.fullAccess && !outranks(access, { fullAccess: nextGroup.fullAccess, permissions: nextGroup.grants })) return res.status(403).json({ message: 'Only administrators can change this account', code: 'ESCALATION' });
  if (roleChanged && !access.fullAccess && resolved!.role === UserRole.ADMIN) return res.status(403).json({ message: 'Only administrators can change this account', code: 'ESCALATION' });
  if (parsed.data.unitId !== undefined && req.auth!.unitId && parsed.data.unitId !== req.auth!.unitId) return res.status(403).json({ message: 'Unit access denied' });
  if (parsed.data.unitId) {
    if (!await prisma.unit.findFirst({ where: { id: parsed.data.unitId, tenantId } })) return res.status(400).json({ message: 'Unit does not belong to this tenant' });
  }
  const nextUnit = parsed.data.unitId !== undefined ? parsed.data.unitId : current.unitId;
  if (nextGroup && (groupChanged || parsed.data.unitId !== undefined)) { const problem = unitScopeProblem(nextGroup, { unitId: nextUnit }); if (problem) throw new AccessError(400, 'GROUP_UNIT_CONFLICT', problem); }
  if (parsed.data.employeeId && !await prisma.employee.findFirst({ where: { id: parsed.data.employeeId, tenantId, status: 'ACTIVE', ...(req.auth!.unitId ? { unitId: req.auth!.unitId } : {}) } })) return res.status(400).json({ message: 'Active employee not found in your scope' });
  // The restaurant always keeps an active administrator: the last one cannot be deactivated, blocked or moved to another group.
  const nextStatus = parsed.data.status ?? current.status;
  const leavesAdmin = targetAccess.fullAccess && current.status === UserStatus.ACTIVE && (!(nextGroup?.fullAccess ?? true) || nextStatus !== UserStatus.ACTIVE);
  if (leavesAdmin && await otherActiveAdmins(tenantId, current.id) === 0) throw lastAdmin('Este é o último administrador ativo do restaurante. Cadastre outro administrador antes de desativá-lo ou mudar o grupo dele.');
  const { password, permissionGroupId: _group, role: _role, ...data } = parsed.data;
  const passwordHash = password ? await bcrypt.hash(password, 12) : undefined;
  const entries: ChangeEntry[] = [];
  if (groupChanged) entries.push({ targetType: 'USER', targetId: current.id, targetName: current.name, action: 'USER_GROUP_CHANGED', field: 'group', previousValue: currentGroup?.name ?? null, newValue: nextGroup?.name ?? null });
  if (roleChanged) entries.push({ targetType: 'USER', targetId: current.id, targetName: current.name, action: 'USER_PROFILE_CHANGED', field: 'role', previousValue: current.role, newValue: resolved!.role });
  if (parsed.data.status !== undefined && parsed.data.status !== current.status) entries.push({ targetType: 'USER', targetId: current.id, targetName: current.name, action: 'USER_STATUS_CHANGED', field: 'status', previousValue: current.status, newValue: parsed.data.status });
  if (parsed.data.unitId !== undefined && parsed.data.unitId !== current.unitId) entries.push({ targetType: 'USER', targetId: current.id, targetName: current.name, action: 'USER_UNIT_CHANGED', field: 'unit', previousValue: current.unitId, newValue: parsed.data.unitId });
  try {
    const user = await prisma.$transaction(async tx => {
      if (leavesAdmin) await guardLastAdmin(tx, tenantId, current.id, 'Este é o último administrador ativo do restaurante. Cadastre outro administrador antes de desativá-lo ou mudar o grupo dele.');
      const updated = await tx.user.update({ where: { id: current.id }, data: { ...data, ...(resolved ? { role: resolved.role, permissionGroupId: resolved.groupId } : {}), ...(passwordHash ? { passwordHash } : {}) }, select: publicFields });
      await tx.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'USER_UPDATED', entityType: 'User', entityId: updated.id, metadata: { fields: Object.keys(parsed.data).filter(key => key !== 'password'), passwordReset: Boolean(password), ...(parsed.data.employeeId !== undefined ? { previousEmployeeId: current.employeeId, employeeId: updated.employeeId } : {}) } } });
      if (entries.length) {
        await bumpAccessVersion(tx, tenantId);
        await recordChanges(tx, actor, entries, { action: 'USER_ACCESS_CHANGED', entityType: 'User', entityId: updated.id, metadata: { changes: entries.map(entry => entry.field).filter(Boolean) as string[] } });
      }
      return updated;
    });
    invalidateSnapshot(tenantId);
    return res.json(present(user));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return res.status(409).json({ message: 'Nome de usuário ou funcionário já vinculado a outro usuário' });
    throw error;
  }
}));

// Business records the user authored (sales, cash desk, stock, fiscal, releases...). Their ids are kept as plain references, so the database would let the account
// go and leave them pointing at nobody: such accounts are deactivated instead of deleted.
async function hasRecords(tenantId: string, userId: string): Promise<boolean> {
  const found = await Promise.all([
    prisma.order.findFirst({ where: { tenantId, createdByUserId: userId }, select: { id: true } }),
    prisma.cashSession.findFirst({ where: { tenantId, OR: [{ openedByUserId: userId }, { closedByUserId: userId }] }, select: { id: true } }),
    prisma.stockMovement.findFirst({ where: { tenantId, actorUserId: userId }, select: { id: true } }),
    prisma.productStockMovement.findFirst({ where: { tenantId, actorUserId: userId }, select: { id: true } }),
    prisma.passwordRelease.findFirst({ where: { tenantId, requestedByUserId: userId }, select: { id: true } }),
    prisma.tefTransaction.findFirst({ where: { tenantId, operatorUserId: userId }, select: { id: true } }),
    prisma.fiscalDocument.findFirst({ where: { tenantId, issuedById: userId }, select: { id: true } }),
    prisma.purchaseOrder.findFirst({ where: { tenantId, receivedById: userId }, select: { id: true } }),
    prisma.inventoryCount.findFirst({ where: { tenantId, OR: [{ startedById: userId }, { closedById: userId }] }, select: { id: true } }),
    prisma.commissionClosing.findFirst({ where: { tenantId, closedById: userId }, select: { id: true } }),
    prisma.loyaltyEntry.findFirst({ where: { tenantId, actorUserId: userId }, select: { id: true } }),
    prisma.aiConversation.findFirst({ where: { tenantId, userId }, select: { id: true } }),
  ]);
  return found.some(Boolean);
}

// Deleting is only possible while nothing refers to the user; otherwise the account is kept (deactivate it) so history and records stay intact.
userRoutes.delete('/:id', guard(async (req, res) => {
  const tenantId = req.auth!.tenantId!; const actor = actorFrom(req); const access = req.auth!.access!;
  const current = await prisma.user.findFirst({ where: { id: req.params.id, tenantId, ...(req.auth!.unitId ? { unitId: req.auth!.unitId } : {}) }, select: { id: true, name: true, email: true, role: true, status: true, permissionGroupId: true } });
  if (!current) throw new AccessError(404, 'USER_NOT_FOUND', 'User not found');
  if (current.id === req.auth!.userId) throw new AccessError(409, 'SELF_CHANGE', 'Você não pode excluir a própria conta.');
  const targetAccess = accessForUser(await snapshotOf(tenantId), current);
  if (!access.fullAccess && !outranks(access, targetAccess)) throw new AccessError(403, 'OUTRANKED', 'Você não tem autoridade para excluir este usuário.');
  const removesAdmin = targetAccess.fullAccess && current.status === UserStatus.ACTIVE;
  if (removesAdmin && await otherActiveAdmins(tenantId, current.id) === 0) throw lastAdmin('Este é o último administrador ativo do restaurante e não pode ser excluído.');
  if (await hasRecords(tenantId, current.id)) throw new AccessError(409, 'USER_HAS_RECORDS', 'Este usuário tem registros no sistema (vendas, caixa, estoque, fiscal). Para preservar o histórico, desative a conta em vez de excluir.');
  try {
    await prisma.$transaction(async tx => {
      if (removesAdmin) await guardLastAdmin(tx, tenantId, current.id, 'Este é o último administrador ativo do restaurante e não pode ser excluído.');
      await tx.user.delete({ where: { id: current.id } });
      await bumpAccessVersion(tx, tenantId);
      await tx.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'USER_DELETED', entityType: 'User', entityId: current.id, metadata: { name: current.name, email: current.email, role: current.role } } });
      await recordChanges(tx, actor, [{ targetType: 'USER', targetId: current.id, targetName: current.name, action: 'USER_DELETED', field: 'user', previousValue: current.email, newValue: null }], { action: 'USER_ACCESS_REMOVED', entityType: 'User', entityId: current.id, metadata: { name: current.name } });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2003' || error.code === 'P2014')) throw new AccessError(409, 'USER_HAS_RECORDS', 'Este usuário tem registros no sistema (vendas, caixa, auditoria). Para preservar o histórico, desative a conta em vez de excluir.');
    throw error;
  }
  invalidateSnapshot(tenantId);
  res.status(204).end();
}));
