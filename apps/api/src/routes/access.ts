import { Router } from 'express';
import type { Request } from 'express';
import { Prisma, UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { PERMISSIONS, PERMISSION_KEYS, catalogTree, isPermissionKey } from '../lib/access/catalog';
import { ACTIONS, ACTION_LABELS, READ_ACTIONS } from '../lib/access/types';
import { actorFrom, canGrantAll, missingFrom, outranks, recordChanges } from '../lib/access/authority';
import type { ChangeEntry } from '../lib/access/authority';
import { computeAccess, explainPermission } from '../lib/access/effective';
import { bumpAccessVersion } from '../lib/access/groups';
import { ensurePermissionRegistry } from '../lib/access/registry';
import { defaultPermissionsFor, isSystemGroupKey } from '../lib/access/presets';
import { accessForUser, groupOfUser, snapshotOf } from '../lib/access/resolve';
import { invalidateSnapshot } from '../lib/access/snapshot';
import { unitScopeProblem } from '../lib/access/assignment';
import { AccessError, guard, parse } from '../lib/access/http';
import type { PermissionKey } from '../lib/access/types';

// Groups, profiles, individual exceptions and the permission history of one restaurant. Who may call each route is decided by the central policy (catalog);
// what each caller may do to each group or user is decided here by authority: nobody gives what they do not hold, and nobody changes a peer or a superior.
export const accessRoutes = Router();
accessRoutes.use(requireAuth, requireTenant);
// Grants and exceptions reference the permission register: it is synced before the first write of this process, never lazily in the middle of one.
accessRoutes.use(async (_req, _res, next) => { try { await ensurePermissionRegistry(); next(); } catch (error) { next(error); } });

const permissionKeySchema = z.string().max(160).refine(isPermissionKey, { message: 'Permissão desconhecida.' });
const nameSchema = z.string().trim().min(2, 'O nome do grupo precisa ter ao menos 2 letras.').max(60, 'O nome do grupo pode ter até 60 caracteres.');
const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use uma cor no formato #RRGGBB.');
const customRole = z.nativeEnum(UserRole).refine(role => role !== UserRole.MASTER_ADMIN && role !== UserRole.ADMIN, 'O perfil Administrador pertence somente ao grupo Administrador.');
const unitFields = {
  unitScope: z.enum(['ALL_UNITS', 'OWN_UNIT', 'SELECTED_UNITS']), crossUnitRead: z.boolean(), consolidatedReports: z.boolean(), unitIds: z.array(z.string().uuid()).max(500),
};
const idParam = z.string().uuid();
const tenantOf = (req: Request) => req.auth!.tenantId!;
const boundUnit = (req: Request) => req.auth!.homeUnitId ?? null;

const permissionList = (rows: { permissionKey: string }[]): PermissionKey[] => rows.map(row => row.permissionKey as PermissionKey).filter(key => PERMISSIONS.has(key));
// Members = users assigned to the group, plus (standard groups) users that never had a group stored and follow the standard group of their profile.
const memberWhere = (tenantId: string, group: { id: string; systemKey: string | null }): Prisma.UserWhereInput => ({ tenantId, OR: [{ permissionGroupId: group.id }, ...(group.systemKey ? [{ permissionGroupId: null, role: group.systemKey as UserRole }] : [])] });
const summaryOf = (group: { id: string; name: string; description: string | null; color: string | null; icon: string | null; systemKey: string | null; baseRole: UserRole; fullAccess: boolean; active: boolean; unitScope: string; crossUnitRead: boolean; consolidatedReports: boolean; sortOrder: number; version: number; createdAt: Date; updatedAt: Date; units: { unitId: string }[]; _count: { users: number; grants: number } }) => ({
  id: group.id, name: group.name, description: group.description, color: group.color, icon: group.icon, systemKey: group.systemKey, baseRole: group.baseRole, fullAccess: group.fullAccess, active: group.active,
  unitScope: group.unitScope, crossUnitRead: group.crossUnitRead, consolidatedReports: group.consolidatedReports, unitIds: group.units.map(unit => unit.unitId), sortOrder: group.sortOrder, version: group.version,
  userCount: group._count.users, permissionCount: group.fullAccess ? PERMISSION_KEYS.length : group._count.grants, createdAt: group.createdAt, updatedAt: group.updatedAt,
});
const groupInclude = { units: { select: { unitId: true } }, _count: { select: { users: true, grants: true } } } satisfies Prisma.PermissionGroupInclude;

// Can the caller change this group? (full-access group aside, only a group the caller strictly outranks.)
function authorityOver(req: Request, group: { fullAccess: boolean; grants: ReadonlySet<PermissionKey> }): boolean {
  const actor = req.auth!.access!;
  return actor.fullAccess || (!group.fullAccess && outranks(actor, { fullAccess: false, permissions: group.grants }));
}
const denyOutranked = (what: string) => new AccessError(403, 'OUTRANKED', `Você não tem autoridade para alterar ${what}: ele(a) possui permissões iguais ou superiores às suas.`);
const denyEscalation = (req: Request, keys: Iterable<string>) => {
  const missing = missingFrom(req.auth!.access!, keys);
  return missing.length ? new AccessError(403, 'ESCALATION', 'Você não pode conceder permissões que você mesmo não possui.', { missing: missing.slice(0, 50), missingCount: missing.length }) : null;
};

async function assertNameFree(tenantId: string, name: string, exceptId?: string) {
  const clash = await prisma.permissionGroup.findFirst({ where: { tenantId, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { NOT: { id: exceptId } } : {}) }, select: { id: true } });
  if (clash) throw new AccessError(409, 'GROUP_NAME_TAKEN', 'Já existe um grupo com este nome.');
}
async function assertUnits(tenantId: string, unitIds: string[]) {
  if (unitIds.length === 0) return;
  const found = await prisma.unit.count({ where: { tenantId, id: { in: unitIds } } });
  if (found !== new Set(unitIds).size) throw new AccessError(400, 'UNIT_NOT_FOUND', 'Alguma unidade escolhida não pertence a este restaurante.');
}
const unitSettingsProblem = (scope: string, unitIds: string[]) => (scope === 'SELECTED_UNITS' && unitIds.length === 0 ? new AccessError(400, 'UNITS_REQUIRED', 'Escolha ao menos uma unidade para operar em unidades específicas.') : null);

// ---- Catalog ------------------------------------------------------------------------------------------------------------------------------------------

accessRoutes.get('/catalog', guard(async (_req, res) => {
  res.json({ actions: ACTIONS.map(([key, label]) => ({ key, label })), readActions: READ_ACTIONS, modules: catalogTree(), total: PERMISSION_KEYS.length });
}));

// ---- Groups -------------------------------------------------------------------------------------------------------------------------------------------

accessRoutes.get('/groups', guard(async (req, res) => {
  const tenantId = tenantOf(req);
  const snapshot = await snapshotOf(tenantId);
  const groups = await prisma.permissionGroup.findMany({ where: { tenantId }, include: groupInclude, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  const unlinked = new Map((await prisma.user.groupBy({ by: ['role'], where: { tenantId, permissionGroupId: null }, _count: { _all: true } })).map(row => [row.role as string, row._count._all]));
  const items = groups.map(group => {
    const data = snapshot.groups.get(group.id);
    const summary = summaryOf(group); summary.userCount += group.systemKey ? unlinked.get(group.systemKey) ?? 0 : 0;
    return { ...summary, editable: authorityOver(req, { fullAccess: group.fullAccess, grants: data?.grants ?? new Set() }) && !group.fullAccess };
  });
  res.json({ items, total: items.length, accessVersion: snapshot.version });
}));

async function detailOf(req: Request, id: string) {
  const tenantId = tenantOf(req);
  const group = await prisma.permissionGroup.findFirst({ where: { id, tenantId }, include: { ...groupInclude, grants: { select: { permissionKey: true } } } });
  if (!group) throw new AccessError(404, 'GROUP_NOT_FOUND', 'Grupo de permissões não encontrado.');
  const permissions = group.fullAccess ? [...PERMISSION_KEYS] : permissionList(group.grants);
  const defaults = isSystemGroupKey(group.systemKey) ? (group.fullAccess ? [...PERMISSION_KEYS] : defaultPermissionsFor(group.systemKey)) : null;
  return { ...summaryOf(group), permissions, defaultPermissions: defaults, editable: !group.fullAccess && authorityOver(req, { fullAccess: false, grants: new Set(permissions) }) };
}

accessRoutes.get('/groups/:id', guard(async (req, res) => { res.json(await detailOf(req, parse(idParam, req.params.id))); }));

accessRoutes.get('/groups/:id/users', guard(async (req, res) => {
  const tenantId = tenantOf(req); const id = parse(idParam, req.params.id);
  if (!await prisma.permissionGroup.findFirst({ where: { id, tenantId }, select: { id: true } })) throw new AccessError(404, 'GROUP_NOT_FOUND', 'Grupo de permissões não encontrado.');
  const unit = boundUnit(req);
  const items = await prisma.user.findMany({ where: { AND: [memberWhere(tenantId, (await prisma.permissionGroup.findFirst({ where: { id, tenantId }, select: { id: true, systemKey: true } }))!), ...(unit ? [{ unitId: unit }] : [])] }, select: { id: true, name: true, username: true, email: true, role: true, status: true, unitId: true, lastAccessAt: true }, orderBy: { name: 'asc' }, take: 500 });
  res.json({ items, total: items.length });
}));

const createGroupSchema = z.object({
  name: nameSchema, description: z.string().trim().max(300).nullable().optional(), color: colorSchema.nullable().optional(), icon: z.string().trim().max(8).nullable().optional(),
  baseRole: customRole.optional(), copyFromGroupId: idParam.optional(), permissions: z.array(permissionKeySchema).max(PERMISSION_KEYS.length).optional(),
  unitScope: unitFields.unitScope.optional(), crossUnitRead: unitFields.crossUnitRead.optional(), consolidatedReports: unitFields.consolidatedReports.optional(), unitIds: unitFields.unitIds.optional(),
});

function grantEntries(group: { id: string; name: string }, previous: Set<string>, next: Set<string>): ChangeEntry[] {
  const entries: ChangeEntry[] = [];
  for (const key of next) if (!previous.has(key)) entries.push({ targetType: 'GROUP', targetId: group.id, targetName: group.name, action: 'GROUP_PERMISSION_GRANTED', permissionKey: key, previousValue: 'DENIED', newValue: 'ALLOWED' });
  for (const key of previous) if (!next.has(key)) entries.push({ targetType: 'GROUP', targetId: group.id, targetName: group.name, action: 'GROUP_PERMISSION_REVOKED', permissionKey: key, previousValue: 'ALLOWED', newValue: 'DENIED' });
  return entries;
}

async function createGroup(req: Request, input: { name: string; description?: string | null; color?: string | null; icon?: string | null; baseRole?: UserRole; permissions: PermissionKey[]; unitScope?: string; crossUnitRead?: boolean; consolidatedReports?: boolean; unitIds?: string[]; action: string; source?: { id: string; name: string } }) {
  const tenantId = tenantOf(req); const actor = actorFrom(req);
  const permissions = [...new Set(input.permissions)];
  const escalation = denyEscalation(req, permissions); if (escalation) throw escalation;
  await assertNameFree(tenantId, input.name);
  const unitIds = input.unitIds ?? []; await assertUnits(tenantId, unitIds);
  const unitScope = (input.unitScope ?? 'ALL_UNITS') as 'ALL_UNITS' | 'OWN_UNIT' | 'SELECTED_UNITS';
  const unitProblem = unitSettingsProblem(unitScope, unitIds); if (unitProblem) throw unitProblem;
  const created = await prisma.$transaction(async tx => {
    const last = await tx.permissionGroup.aggregate({ where: { tenantId }, _max: { sortOrder: true } });
    const group = await tx.permissionGroup.create({
      data: {
        tenantId, name: input.name, description: input.description ?? null, color: input.color ?? null, icon: input.icon ?? null, baseRole: input.baseRole ?? UserRole.STAFF, unitScope,
        crossUnitRead: input.crossUnitRead ?? false, consolidatedReports: input.consolidatedReports ?? false, sortOrder: Math.max(100, (last._max.sortOrder ?? 0) + 1), createdByUserId: actor.userId,
        ...(permissions.length ? { grants: { create: permissions.map(permissionKey => ({ permissionKey, grantedById: actor.userId })) } } : {}),
        ...(unitIds.length ? { units: { create: [...new Set(unitIds)].map(unitId => ({ unitId })) } } : {}),
      },
      select: { id: true, name: true },
    });
    await bumpAccessVersion(tx, tenantId);
    await recordChanges(tx, actor, [{ targetType: 'GROUP', targetId: group.id, targetName: group.name, action: input.action, newValue: `${permissions.length} permissões${input.source ? ` (a partir de ${input.source.name})` : ''}` }, ...grantEntries(group, new Set(), new Set(permissions))],
      { action: input.action, entityType: 'PermissionGroup', entityId: group.id, metadata: { name: group.name, permissions: permissions.length, ...(input.source ? { copiedFrom: input.source.id } : {}) } });
    return group;
  });
  invalidateSnapshot(tenantId);
  return created.id;
}

accessRoutes.post('/groups', guard(async (req, res) => {
  const body = parse(createGroupSchema, req.body); const tenantId = tenantOf(req);
  let permissions = body.permissions ?? []; let source: { id: string; name: string } | undefined;
  if (body.copyFromGroupId) {
    const from = await prisma.permissionGroup.findFirst({ where: { id: body.copyFromGroupId, tenantId }, include: { grants: { select: { permissionKey: true } } } });
    if (!from) throw new AccessError(404, 'GROUP_NOT_FOUND', 'O grupo de origem não foi encontrado.');
    permissions = from.fullAccess ? [...PERMISSION_KEYS] : permissionList(from.grants); source = { id: from.id, name: from.name };
  }
  const id = await createGroup(req, { ...body, permissions: permissions as PermissionKey[], action: source ? 'GROUP_DUPLICATED' : 'GROUP_CREATED', source });
  res.status(201).json(await detailOf(req, id));
}));

accessRoutes.post('/groups/:id/duplicate', guard(async (req, res) => {
  const tenantId = tenantOf(req); const id = parse(idParam, req.params.id);
  const body = parse(z.object({ name: nameSchema.optional() }), req.body ?? {});
  const from = await prisma.permissionGroup.findFirst({ where: { id, tenantId }, include: { grants: { select: { permissionKey: true } }, units: { select: { unitId: true } } } });
  if (!from) throw new AccessError(404, 'GROUP_NOT_FOUND', 'Grupo de permissões não encontrado.');
  let name = body.name ?? `${from.name} (cópia)`;
  if (!body.name) for (let n = 2; await prisma.permissionGroup.findFirst({ where: { tenantId, name: { equals: name, mode: 'insensitive' } }, select: { id: true } }); n++) name = `${from.name} (cópia ${n})`;
  const permissions = from.fullAccess ? [...PERMISSION_KEYS] : permissionList(from.grants);
  const newId = await createGroup(req, {
    name, description: from.description, color: from.color, icon: from.icon, baseRole: from.fullAccess || from.baseRole === UserRole.ADMIN ? UserRole.STAFF : from.baseRole, permissions,
    unitScope: from.unitScope, crossUnitRead: from.crossUnitRead, consolidatedReports: from.consolidatedReports, unitIds: from.units.map(unit => unit.unitId), action: 'GROUP_DUPLICATED', source: { id: from.id, name: from.name },
  });
  res.status(201).json(await detailOf(req, newId));
}));

const updateGroupSchema = z.object({
  name: nameSchema, description: z.string().trim().max(300).nullable(), color: colorSchema.nullable(), icon: z.string().trim().max(8).nullable(), baseRole: customRole, active: z.boolean(),
  ...unitFields, transferToGroupId: idParam.nullable(), expectedVersion: z.number().int().min(1),
}).partial();

// Moves every member of `from` to `to` (profile follows the destination when it is the full-access group); returns how many moved.
async function transferMembers(tx: Prisma.TransactionClient, tenantId: string, from: { id: string; systemKey: string | null }, to: { id: string; fullAccess: boolean; name: string; baseRole: UserRole }, actor: ReturnType<typeof actorFrom>, fromName: string, entries: ChangeEntry[]) {
  const where = memberWhere(tenantId, from);
  const members = await tx.user.findMany({ where, select: { id: true, name: true } });
  if (members.length === 0) return 0;
  // The profile follows the destination group, exactly like choosing only a group for a user does.
  await tx.user.updateMany({ where, data: { permissionGroupId: to.id, role: to.fullAccess ? UserRole.ADMIN : to.baseRole } });
  for (const member of members) entries.push({ targetType: 'USER', targetId: member.id, targetName: member.name, action: 'USER_GROUP_CHANGED', field: 'group', previousValue: fromName, newValue: to.name });
  void actor;
  return members.length;
}

accessRoutes.patch('/groups/:id', guard(async (req, res) => {
  const tenantId = tenantOf(req); const id = parse(idParam, req.params.id); const body = parse(updateGroupSchema, req.body); const actor = actorFrom(req);
  const current = await prisma.permissionGroup.findFirst({ where: { id, tenantId }, include: { grants: { select: { permissionKey: true } }, units: { select: { unitId: true } } } });
  if (!current) throw new AccessError(404, 'GROUP_NOT_FOUND', 'Grupo de permissões não encontrado.');
  const grants = new Set(permissionList(current.grants));
  const accessPatch = ['active', 'unitScope', 'crossUnitRead', 'consolidatedReports', 'unitIds', 'baseRole'] as const;
  if (current.fullAccess) {
    if (accessPatch.some(key => body[key] !== undefined)) throw new AccessError(409, 'FULL_ACCESS_LOCKED', 'O grupo Administrador sempre tem acesso completo a todas as unidades e não pode ser desativado ou restringido.');
    if (!req.auth!.access!.fullAccess) throw denyOutranked('o grupo Administrador');
  } else if (!authorityOver(req, { fullAccess: false, grants })) throw denyOutranked(`o grupo "${current.name}"`);
  if (body.expectedVersion !== undefined && body.expectedVersion !== current.version) throw new AccessError(409, 'GROUP_CHANGED', 'Este grupo foi alterado por outra pessoa. Atualize a tela e tente novamente.', { version: current.version });
  if (body.name !== undefined && body.name.toLowerCase() !== current.name.toLowerCase()) await assertNameFree(tenantId, body.name, id);

  const unitScope = (body.unitScope ?? current.unitScope) as 'ALL_UNITS' | 'OWN_UNIT' | 'SELECTED_UNITS';
  const unitIds = body.unitIds ?? current.units.map(unit => unit.unitId);
  await assertUnits(tenantId, unitIds);
  const unitProblem = unitSettingsProblem(unitScope, unitIds); if (unitProblem) throw unitProblem;
  const becomesInactive = body.active === false && current.active;
  let transferTo: { id: string; fullAccess: boolean; name: string; baseRole: UserRole } | null = null;
  const members = await prisma.user.findMany({ where: memberWhere(tenantId, current), select: { id: true, name: true, unitId: true } });
  if (becomesInactive && members.length > 0) {
    if (!body.transferToGroupId) throw new AccessError(409, 'GROUP_HAS_USERS', `Este grupo tem ${members.length} usuário(s). Escolha outro grupo para receber esses usuários antes de desativar.`, { users: members.length });
    transferTo = await destinationGroup(req, body.transferToGroupId, id, members);
  }
  // Tightening the unit scope must not leave members outside it.
  const stays = transferTo ? [] : members;
  const scopeChanged = body.unitScope !== undefined || body.unitIds !== undefined;
  if (scopeChanged) for (const member of stays) { const problem = unitScopeProblem({ unitScope, unitIds }, member); if (problem) throw new AccessError(409, 'GROUP_UNIT_CONFLICT', `${member.name}: ${problem}`, { userId: member.id }); }

  const entries: ChangeEntry[] = [];
  const track = (field: string, previous: unknown, next: unknown) => { if (next !== undefined && JSON.stringify(previous) !== JSON.stringify(next)) entries.push({ targetType: 'GROUP', targetId: id, targetName: body.name ?? current.name, action: 'GROUP_UPDATED', field, previousValue: String(previous ?? ''), newValue: String(next ?? '') }); };
  track('name', current.name, body.name); track('description', current.description, body.description); track('color', current.color, body.color); track('icon', current.icon, body.icon); track('baseRole', current.baseRole, body.baseRole);
  track('active', current.active, body.active); track('unitScope', current.unitScope, body.unitScope); track('crossUnitRead', current.crossUnitRead, body.crossUnitRead); track('consolidatedReports', current.consolidatedReports, body.consolidatedReports);
  if (body.unitIds !== undefined) track('unitIds', current.units.map(unit => unit.unitId).sort(), [...new Set(body.unitIds)].sort());
  await prisma.$transaction(async tx => {
    const locked = await tx.permissionGroup.updateMany({ where: { id, tenantId, version: current.version }, data: { version: { increment: 1 } } });
    if (locked.count !== 1) throw new AccessError(409, 'GROUP_CHANGED', 'Este grupo foi alterado por outra pessoa. Atualize a tela e tente novamente.');
    await tx.permissionGroup.update({ where: { id }, data: {
      ...(body.name !== undefined ? { name: body.name } : {}), ...(body.description !== undefined ? { description: body.description } : {}), ...(body.color !== undefined ? { color: body.color } : {}), ...(body.icon !== undefined ? { icon: body.icon } : {}),
      ...(body.baseRole !== undefined ? { baseRole: body.baseRole } : {}), ...(body.active !== undefined ? { active: body.active } : {}), ...(body.unitScope !== undefined ? { unitScope: body.unitScope } : {}),
      ...(body.crossUnitRead !== undefined ? { crossUnitRead: body.crossUnitRead } : {}), ...(body.consolidatedReports !== undefined ? { consolidatedReports: body.consolidatedReports } : {}),
    } });
    if (body.unitIds !== undefined) {
      await tx.permissionGroupUnit.deleteMany({ where: { groupId: id } });
      if (body.unitIds.length) await tx.permissionGroupUnit.createMany({ data: [...new Set(body.unitIds)].map(unitId => ({ groupId: id, unitId })) });
    }
    if (transferTo) await transferMembers(tx, tenantId, current, transferTo, actor, body.name ?? current.name, entries);
    await bumpAccessVersion(tx, tenantId);
    if (entries.length) await recordChanges(tx, actor, entries, { action: 'PERMISSION_GROUP_UPDATED', entityType: 'PermissionGroup', entityId: id, metadata: { name: body.name ?? current.name, fields: entries.map(entry => entry.field).filter(Boolean) as string[] } as Prisma.InputJsonValue });
  });
  invalidateSnapshot(tenantId);
  res.json(await detailOf(req, id));
}));

// The group that receives users moved out of another one: it must exist, be active, be one the caller may assign (strictly outranked, never the full-access
// group unless the caller has it) and fit the members' units.
async function destinationGroup(req: Request, targetId: string, fromId: string, members: { name: string; unitId: string | null }[]) {
  const tenantId = tenantOf(req);
  if (targetId === fromId) throw new AccessError(400, 'TRANSFER_SAME_GROUP', 'Escolha um grupo diferente para receber os usuários.');
  const target = await prisma.permissionGroup.findFirst({ where: { id: targetId, tenantId }, include: { grants: { select: { permissionKey: true } }, units: { select: { unitId: true } } } });
  if (!target) throw new AccessError(404, 'GROUP_NOT_FOUND', 'O grupo de destino não foi encontrado.');
  if (!target.active) throw new AccessError(409, 'GROUP_INACTIVE', 'O grupo de destino está desativado.');
  const actor = req.auth!.access!;
  if (!actor.fullAccess && !outranks(actor, { fullAccess: target.fullAccess, permissions: new Set(permissionList(target.grants)) })) throw new AccessError(403, 'ESCALATION', 'Você não pode transferir usuários para um grupo com permissões iguais ou superiores às suas.');
  for (const member of members) { const problem = unitScopeProblem({ unitScope: target.unitScope, unitIds: target.units.map(unit => unit.unitId) }, member); if (problem) throw new AccessError(409, 'GROUP_UNIT_CONFLICT', `${member.name}: ${problem}`); }
  return { id: target.id, fullAccess: target.fullAccess, name: target.name, baseRole: target.baseRole };
}

const permissionsBodySchema = z.object({ permissions: z.array(permissionKeySchema).max(PERMISSION_KEYS.length), expectedVersion: z.number().int().min(1).optional() });

// Replaces the permission set of a group (the editor's "Salvar alterações"); `entriesAction` names the operation in the history.
async function replacePermissions(req: Request, id: string, next: Set<PermissionKey>, expectedVersion: number | undefined, operation: { action: string; note?: string; extra?: { units?: { unitScope: string; crossUnitRead: boolean; consolidatedReports: boolean; unitIds: string[] } } }) {
  const tenantId = tenantOf(req); const actor = actorFrom(req);
  const group = await prisma.permissionGroup.findFirst({ where: { id, tenantId }, include: { grants: { select: { permissionKey: true } } } });
  if (!group) throw new AccessError(404, 'GROUP_NOT_FOUND', 'Grupo de permissões não encontrado.');
  if (group.fullAccess) throw new AccessError(409, 'FULL_ACCESS_LOCKED', 'O grupo Administrador sempre tem acesso completo e não pode ser reduzido.');
  const previous = new Set(permissionList(group.grants));
  if (!authorityOver(req, { fullAccess: false, grants: previous })) throw denyOutranked(`o grupo "${group.name}"`);
  const added = [...next].filter(key => !previous.has(key)); const removed = [...previous].filter(key => !next.has(key));
  const escalation = denyEscalation(req, added); if (escalation) throw escalation;
  if (expectedVersion !== undefined && expectedVersion !== group.version) throw new AccessError(409, 'GROUP_CHANGED', 'Este grupo foi alterado por outra pessoa. Atualize a tela e tente novamente.', { version: group.version });
  await prisma.$transaction(async tx => {
    const locked = await tx.permissionGroup.updateMany({ where: { id, tenantId, version: group.version }, data: { version: { increment: 1 } } });
    if (locked.count !== 1) throw new AccessError(409, 'GROUP_CHANGED', 'Este grupo foi alterado por outra pessoa. Atualize a tela e tente novamente.');
    if (removed.length) await tx.permissionGroupGrant.deleteMany({ where: { groupId: id, permissionKey: { in: removed } } });
    // Rows that left the catalog (deprecated keys) are dropped as well, so a group never keeps grants nobody can see.
    const stale = group.grants.map(grant => grant.permissionKey).filter(key => !PERMISSIONS.has(key as PermissionKey));
    if (stale.length) await tx.permissionGroupGrant.deleteMany({ where: { groupId: id, permissionKey: { in: stale } } });
    if (added.length) await tx.permissionGroupGrant.createMany({ data: added.map(permissionKey => ({ groupId: id, permissionKey, grantedById: actor.userId })), skipDuplicates: true });
    const units = operation.extra?.units;
    if (units) {
      await tx.permissionGroup.update({ where: { id }, data: { unitScope: units.unitScope as 'ALL_UNITS' | 'OWN_UNIT' | 'SELECTED_UNITS', crossUnitRead: units.crossUnitRead, consolidatedReports: units.consolidatedReports } });
      await tx.permissionGroupUnit.deleteMany({ where: { groupId: id } });
      if (units.unitIds.length) await tx.permissionGroupUnit.createMany({ data: units.unitIds.map(unitId => ({ groupId: id, unitId })) });
    }
    await bumpAccessVersion(tx, tenantId);
    const entries = grantEntries(group, previous, next);
    if (entries.length === 0) entries.push({ targetType: 'GROUP', targetId: id, targetName: group.name, action: operation.action, newValue: operation.note ?? 'sem diferenças' });
    await recordChanges(tx, actor, entries, { action: operation.action, entityType: 'PermissionGroup', entityId: id, metadata: { name: group.name, added: added.length, removed: removed.length, ...(operation.note ? { note: operation.note } : {}) } });
  });
  invalidateSnapshot(tenantId);
  return { added: added.length, removed: removed.length };
}

accessRoutes.put('/groups/:id/permissions', guard(async (req, res) => {
  const id = parse(idParam, req.params.id); const body = parse(permissionsBodySchema, req.body);
  const change = await replacePermissions(req, id, new Set(body.permissions as PermissionKey[]), body.expectedVersion, { action: 'GROUP_PERMISSIONS_UPDATED' });
  res.json({ ...change, group: await detailOf(req, id) });
}));

accessRoutes.post('/groups/:id/restore-defaults', guard(async (req, res) => {
  const tenantId = tenantOf(req); const id = parse(idParam, req.params.id); const body = parse(z.object({ expectedVersion: z.number().int().min(1).optional() }), req.body ?? {});
  const group = await prisma.permissionGroup.findFirst({ where: { id, tenantId }, select: { systemKey: true, fullAccess: true } });
  if (!group) throw new AccessError(404, 'GROUP_NOT_FOUND', 'Grupo de permissões não encontrado.');
  if (group.fullAccess) throw new AccessError(409, 'FULL_ACCESS_LOCKED', 'O grupo Administrador sempre tem acesso completo; não há o que restaurar.');
  if (!isSystemGroupKey(group.systemKey)) throw new AccessError(409, 'NOT_A_STANDARD_GROUP', 'Somente os grupos padrão têm uma configuração original para restaurar.');
  const change = await replacePermissions(req, id, new Set(defaultPermissionsFor(group.systemKey)), body.expectedVersion, { action: 'GROUP_PERMISSIONS_RESTORED', note: 'configuração padrão' });
  res.json({ ...change, group: await detailOf(req, id) });
}));

accessRoutes.post('/groups/:id/copy-from', guard(async (req, res) => {
  const tenantId = tenantOf(req); const id = parse(idParam, req.params.id);
  const body = parse(z.object({ sourceGroupId: idParam, expectedVersion: z.number().int().min(1).optional() }), req.body);
  const source = await prisma.permissionGroup.findFirst({ where: { id: body.sourceGroupId, tenantId }, include: { grants: { select: { permissionKey: true } } } });
  if (!source) throw new AccessError(404, 'GROUP_NOT_FOUND', 'O grupo de origem não foi encontrado.');
  const next = new Set<PermissionKey>(source.fullAccess ? PERMISSION_KEYS : permissionList(source.grants));
  const change = await replacePermissions(req, id, next, body.expectedVersion, { action: 'GROUP_PERMISSIONS_COPIED', note: `copiadas de ${source.name}` });
  res.json({ ...change, group: await detailOf(req, id) });
}));

accessRoutes.delete('/groups/:id', guard(async (req, res) => {
  const tenantId = tenantOf(req); const id = parse(idParam, req.params.id); const actor = actorFrom(req);
  const transferToGroupId = typeof req.query.transferToGroupId === 'string' ? parse(idParam, req.query.transferToGroupId) : undefined;
  const group = await prisma.permissionGroup.findFirst({ where: { id, tenantId }, include: { grants: { select: { permissionKey: true } } } });
  if (!group) throw new AccessError(404, 'GROUP_NOT_FOUND', 'Grupo de permissões não encontrado.');
  if (group.systemKey) throw new AccessError(409, 'SYSTEM_GROUP', 'Os grupos padrão não podem ser excluídos. Você pode editar as permissões ou desativar o grupo.');
  if (!authorityOver(req, { fullAccess: false, grants: new Set(permissionList(group.grants)) })) throw denyOutranked(`o grupo "${group.name}"`);
  const members = await prisma.user.findMany({ where: { tenantId, permissionGroupId: id }, select: { id: true, name: true, unitId: true } });
  let target: { id: string; fullAccess: boolean; name: string; baseRole: UserRole } | null = null;
  if (members.length > 0) {
    if (!transferToGroupId) throw new AccessError(409, 'GROUP_HAS_USERS', `Este grupo tem ${members.length} usuário(s). Escolha outro grupo para receber esses usuários antes de excluir.`, { users: members.length });
    target = await destinationGroup(req, transferToGroupId, id, members);
  }
  await prisma.$transaction(async tx => {
    const entries: ChangeEntry[] = [];
    if (target) await transferMembers(tx, tenantId, group, target, actor, group.name, entries);
    await tx.permissionGroup.delete({ where: { id } });
    await bumpAccessVersion(tx, tenantId);
    entries.push({ targetType: 'GROUP', targetId: id, targetName: group.name, action: 'GROUP_DELETED', previousValue: `${group.grants.length} permissões`, newValue: target ? `usuários transferidos para ${target.name}` : null });
    await recordChanges(tx, actor, entries, { action: 'PERMISSION_GROUP_DELETED', entityType: 'PermissionGroup', entityId: id, metadata: { name: group.name, transferred: members.length, ...(target ? { transferredTo: target.id } : {}) } });
  });
  invalidateSnapshot(tenantId);
  res.json({ deleted: true, transferred: members.length });
}));

// ---- Individual exceptions ----------------------------------------------------------------------------------------------------------------------------

async function targetUser(req: Request, id: string) {
  const tenantId = tenantOf(req); const unit = boundUnit(req);
  const user = await prisma.user.findFirst({ where: { id, tenantId, ...(unit ? { unitId: unit } : {}) }, select: { id: true, name: true, email: true, username: true, role: true, status: true, unitId: true, permissionGroupId: true, lastAccessAt: true } });
  if (!user) throw new AccessError(404, 'USER_NOT_FOUND', 'Usuário não encontrado.');
  return user;
}

accessRoutes.get('/users/:id/permissions', guard(async (req, res) => {
  const tenantId = tenantOf(req); const user = await targetUser(req, parse(idParam, req.params.id));
  const snapshot = await snapshotOf(tenantId);
  const group = groupOfUser(snapshot, user); const override = snapshot.overrides.get(user.id);
  const access = computeAccess(group, override, snapshot.version);
  const rows = await prisma.userPermissionOverride.findMany({ where: { tenantId, userId: user.id }, select: { permissionKey: true, effect: true, reason: true, createdAt: true, updatedAt: true, createdByUserId: true }, orderBy: { permissionKey: 'asc' } });
  const creators = await prisma.user.findMany({ where: { tenantId, id: { in: [...new Set(rows.map(row => row.createdByUserId).filter((value): value is string => Boolean(value)))] } }, select: { id: true, name: true } });
  res.json({
    user, version: snapshot.version, fullAccess: access.fullAccess,
    group: group && { id: group.id, name: group.name, systemKey: group.systemKey, fullAccess: group.fullAccess, active: group.active, unitScope: group.unitScope, crossUnitRead: group.crossUnitRead, consolidatedReports: group.consolidatedReports, unitIds: group.unitIds },
    permissions: PERMISSION_KEYS.map(key => ({ key, ...explainPermission(key, group, override) })),
    overrides: rows.map(row => ({ permissionKey: row.permissionKey, effect: row.effect, reason: row.reason, createdAt: row.createdAt, updatedAt: row.updatedAt, createdBy: creators.find(item => item.id === row.createdByUserId)?.name ?? null })),
    editable: !access.fullAccess && user.id !== req.auth!.userId && outranks(req.auth!.access!, access),
  });
}));

const overridesSchema = z.object({ grants: z.array(permissionKeySchema).max(PERMISSION_KEYS.length), denies: z.array(permissionKeySchema).max(PERMISSION_KEYS.length), reason: z.string().trim().max(300).optional() });

accessRoutes.put('/users/:id/overrides', guard(async (req, res) => {
  const tenantId = tenantOf(req); const actor = actorFrom(req); const user = await targetUser(req, parse(idParam, req.params.id)); const body = parse(overridesSchema, req.body);
  const grants = new Set(body.grants as PermissionKey[]); const denies = new Set(body.denies as PermissionKey[]);
  for (const key of grants) if (denies.has(key)) throw new AccessError(400, 'CONFLICTING_OVERRIDE', 'Uma permissão não pode ser liberada e retirada ao mesmo tempo.', { permission: key });
  if (user.id === actor.userId) throw new AccessError(409, 'SELF_CHANGE', 'Você não pode alterar as suas próprias permissões.');
  const snapshot = await snapshotOf(tenantId);
  const targetAccess = accessForUser(snapshot, user);
  if (!outranks(req.auth!.access!, targetAccess)) throw denyOutranked(`as permissões de ${user.name}`);
  if (targetAccess.fullAccess) throw new AccessError(409, 'ADMIN_PROTECTED', 'Usuários do grupo Administrador têm acesso completo e não aceitam exceções individuais.');
  const escalation = denyEscalation(req, grants); if (escalation) throw escalation;
  const existing = await prisma.userPermissionOverride.findMany({ where: { tenantId, userId: user.id }, select: { permissionKey: true, effect: true } });
  const before = new Map(existing.map(row => [row.permissionKey as PermissionKey, row.effect]));
  const entries: ChangeEntry[] = [];
  const label = (effect: string | undefined) => (effect === 'GRANT' ? 'GRANT' : effect === 'DENY' ? 'DENY' : 'INHERITED');
  const wanted = new Map<PermissionKey, 'GRANT' | 'DENY'>();
  for (const key of grants) wanted.set(key, 'GRANT');
  for (const key of denies) wanted.set(key, 'DENY');
  for (const key of new Set([...before.keys(), ...wanted.keys()])) {
    const previous = before.get(key); const next = wanted.get(key);
    if (previous === next) continue;
    entries.push({ targetType: 'USER', targetId: user.id, targetName: user.name, action: next === 'GRANT' ? 'USER_PERMISSION_GRANTED' : next === 'DENY' ? 'USER_PERMISSION_DENIED' : 'USER_PERMISSION_RESET', permissionKey: key, previousValue: label(previous), newValue: label(next) });
  }
  await prisma.$transaction(async tx => {
    const drop = [...before.keys()].filter(key => !wanted.has(key));
    if (drop.length) await tx.userPermissionOverride.deleteMany({ where: { tenantId, userId: user.id, permissionKey: { in: drop } } });
    for (const [key, effect] of wanted) {
      if (before.get(key) === effect) continue;
      await tx.userPermissionOverride.upsert({ where: { userId_permissionKey: { userId: user.id, permissionKey: key } }, create: { tenantId, userId: user.id, permissionKey: key, effect, reason: body.reason ?? null, createdByUserId: actor.userId }, update: { effect, reason: body.reason ?? null, createdByUserId: actor.userId } });
    }
    await bumpAccessVersion(tx, tenantId);
    if (entries.length) await recordChanges(tx, actor, entries, { action: 'USER_PERMISSIONS_UPDATED', entityType: 'User', entityId: user.id, metadata: { changes: entries.length, ...(body.reason ? { reason: body.reason } : {}) } });
  });
  invalidateSnapshot(tenantId);
  res.json({ changed: entries.length });
}));

accessRoutes.delete('/users/:id/overrides', guard(async (req, res) => {
  const tenantId = tenantOf(req); const actor = actorFrom(req); const user = await targetUser(req, parse(idParam, req.params.id));
  if (user.id === actor.userId) throw new AccessError(409, 'SELF_CHANGE', 'Você não pode alterar as suas próprias permissões.');
  const snapshot = await snapshotOf(tenantId);
  const targetAccess = accessForUser(snapshot, user);
  if (!outranks(req.auth!.access!, targetAccess)) throw denyOutranked(`as permissões de ${user.name}`);
  const rows = await prisma.userPermissionOverride.findMany({ where: { tenantId, userId: user.id }, select: { permissionKey: true, effect: true } });
  if (rows.length) await prisma.$transaction(async tx => {
    await tx.userPermissionOverride.deleteMany({ where: { tenantId, userId: user.id } });
    await bumpAccessVersion(tx, tenantId);
    await recordChanges(tx, actor, rows.map(row => ({ targetType: 'USER' as const, targetId: user.id, targetName: user.name, action: 'USER_PERMISSION_RESET', permissionKey: row.permissionKey, previousValue: row.effect, newValue: 'INHERITED' })),
      { action: 'USER_PERMISSIONS_RESTORED', entityType: 'User', entityId: user.id, metadata: { removed: rows.length } });
  });
  invalidateSnapshot(tenantId);
  res.json({ restored: rows.length });
}));

accessRoutes.post('/users/:id/revoke-sessions', guard(async (req, res) => {
  const tenantId = tenantOf(req); const actor = actorFrom(req); const user = await targetUser(req, parse(idParam, req.params.id));
  if (user.id !== actor.userId) {
    const targetAccess = accessForUser(await snapshotOf(tenantId), user);
    if (!outranks(req.auth!.access!, targetAccess)) throw denyOutranked(`o acesso de ${user.name}`);
  }
  await prisma.$transaction(async tx => {
    await tx.user.update({ where: { id: user.id }, data: { authVersion: { increment: 1 } } });
    await recordChanges(tx, actor, [{ targetType: 'USER', targetId: user.id, targetName: user.name, action: 'USER_SESSIONS_REVOKED', field: 'sessions', newValue: 'encerradas' }], { action: 'USER_SESSIONS_REVOKED', entityType: 'User', entityId: user.id });
  });
  res.json({ revoked: true });
}));

// ---- History ------------------------------------------------------------------------------------------------------------------------------------------

const historyQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(50),
  targetType: z.enum(['GROUP', 'USER']).optional(), targetId: idParam.optional(), actorUserId: idParam.optional(), permissionKey: permissionKeySchema.optional(),
  action: z.string().trim().min(1).max(60).optional(), from: z.string().datetime().optional(), to: z.string().datetime().optional(),
});

accessRoutes.get('/history', guard(async (req, res) => {
  if (req.auth!.unitId) throw new AccessError(403, 'TENANT_WIDE_REQUIRED', 'O histórico de permissões é do restaurante inteiro: peça a um usuário sem unidade fixa.');
  const query = parse(historyQuery, req.query);
  if (query.from && query.to && new Date(query.from) > new Date(query.to)) throw new AccessError(400, 'INVALID_RANGE', 'Período inválido.');
  const where: Prisma.PermissionChangeLogWhereInput = {
    tenantId: tenantOf(req), ...(query.targetType ? { targetType: query.targetType } : {}), ...(query.targetId ? { targetId: query.targetId } : {}), ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
    ...(query.permissionKey ? { permissionKey: query.permissionKey } : {}), ...(query.action ? { action: query.action } : {}),
    ...(query.from || query.to ? { createdAt: { ...(query.from ? { gte: new Date(query.from) } : {}), ...(query.to ? { lte: new Date(query.to) } : {}) } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.permissionChangeLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    prisma.permissionChangeLog.count({ where }),
  ]);
  const items = rows.map(row => {
    const entry = row.permissionKey ? PERMISSIONS.get(row.permissionKey as PermissionKey) : undefined;
    return { id: row.id, createdAt: row.createdAt, actorUserId: row.actorUserId, actorName: row.actorName, targetType: row.targetType, targetId: row.targetId, targetName: row.targetName, action: row.action,
      permissionKey: row.permissionKey, permissionLabel: entry ? `${entry.label} — ${ACTION_LABELS[entry.action]}` : row.permissionKey, field: row.field, previousValue: row.previousValue, newValue: row.newValue, unitId: row.unitId, source: row.source, ip: row.ip };
  });
  res.json({ items, total, page: query.page, pageSize: query.pageSize });
}));

