import type { UserRole } from '@prisma/client';
import { prisma } from '../prisma';
import { computeAccess, type EffectiveAccess, type GroupData } from './effective';
import { ensureSystemGroups } from './groups';
import { getSnapshot, invalidateSnapshot, type TenantSnapshot } from './snapshot';
import { SYSTEM_GROUP_KEYS } from './types';

// The group a user answers to: the one assigned to the user, or - for a user that has none yet - the standard group of the user's role.
export function groupOfUser(snapshot: TenantSnapshot, user: { role: UserRole | string; permissionGroupId: string | null }): GroupData | null {
  if (user.permissionGroupId) return snapshot.groups.get(user.permissionGroupId) ?? null;
  const standard = (SYSTEM_GROUP_KEYS as readonly string[]).includes(user.role) ? snapshot.systemByKey.get(user.role) : undefined;
  return standard ? snapshot.groups.get(standard) ?? null : null;
}

export const accessForUser = (snapshot: TenantSnapshot, user: { id: string; role: UserRole | string; permissionGroupId: string | null }): EffectiveAccess =>
  computeAccess(groupOfUser(snapshot, user), snapshot.overrides.get(user.id), snapshot.version);

// Snapshot of a restaurant's access rules; a restaurant that has no standard groups yet gets them first (once).
export async function snapshotOf(tenantId: string, knownVersion?: number): Promise<TenantSnapshot> {
  let version = knownVersion ?? (await prisma.tenant.findUnique({ where: { id: tenantId }, select: { accessVersion: true } }))?.accessVersion ?? 0;
  let snapshot = await getSnapshot(tenantId, version);
  if (snapshot.systemByKey.size < SYSTEM_GROUP_KEYS.length) {
    const ensured = await ensureSystemGroups(tenantId);
    invalidateSnapshot(tenantId);
    version = ensured.version ?? (await prisma.tenant.findUnique({ where: { id: tenantId }, select: { accessVersion: true } }))?.accessVersion ?? version;
    snapshot = await getSnapshot(tenantId, version);
  }
  return snapshot;
}

// Active users of a restaurant (optionally inside one unit or company-wide) whose effective permissions include `permission`.
// Used where a list of people is defined by what they may do (sellers of the PDV) rather than by their profile label.
export async function usersWithPermission(tenantId: string, permission: string, unitId: string | null, take = 200): Promise<{ id: string; name: string; role: UserRole }[]> {
  const snapshot = await snapshotOf(tenantId);
  const rows = await prisma.user.findMany({ where: { tenantId, status: 'ACTIVE', ...(unitId ? { OR: [{ unitId }, { unitId: null }] } : {}) }, select: { id: true, name: true, role: true, permissionGroupId: true }, orderBy: { name: 'asc' } });
  return rows.filter(user => accessForUser(snapshot, user).has(permission)).slice(0, take).map(({ id, name, role }) => ({ id, name, role }));
}
