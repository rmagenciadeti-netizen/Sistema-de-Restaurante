import type { PermissionKey, SystemGroupKey } from './types';
import { prisma } from '../prisma';
import type { Db } from './registry';
import type { GroupData, OverrideData, UnitScope } from './effective';
import { isSystemGroupKey } from './presets';

// What the API knows about a restaurant's access rules: its groups (with their grants and units) and the individual exceptions of its users.
// One snapshot per restaurant, valid while Tenant.accessVersion is unchanged (every writer bumps it in its transaction) and, as a safety net, for a short time.
export type TenantSnapshot = { tenantId: string; version: number; loadedAt: number; groups: Map<string, GroupData>; systemByKey: Map<string, string>; overrides: Map<string, OverrideData> };

const TTL_MS = 30_000;
const MAX_TENANTS = 300;
const cache = new Map<string, TenantSnapshot>();
const loading = new Map<string, Promise<TenantSnapshot>>();

export async function loadSnapshot(tenantId: string, version: number, db: Db = prisma, now = Date.now()): Promise<TenantSnapshot> {
  const [groups, overrides] = await Promise.all([
    db.permissionGroup.findMany({
      where: { tenantId },
      select: { id: true, name: true, color: true, icon: true, systemKey: true, baseRole: true, fullAccess: true, active: true, unitScope: true, crossUnitRead: true, consolidatedReports: true, version: true, grants: { select: { permissionKey: true } }, units: { select: { unitId: true } } },
    }),
    db.userPermissionOverride.findMany({ where: { tenantId }, select: { userId: true, permissionKey: true, effect: true } }),
  ]);
  const groupMap = new Map<string, GroupData>(); const systemByKey = new Map<string, string>();
  for (const group of groups) {
    const systemKey: SystemGroupKey | null = isSystemGroupKey(group.systemKey) ? group.systemKey : null;
    groupMap.set(group.id, {
      id: group.id, name: group.name, color: group.color, icon: group.icon, systemKey, baseRole: group.baseRole, fullAccess: group.fullAccess, active: group.active, unitScope: group.unitScope as UnitScope,
      crossUnitRead: group.crossUnitRead, consolidatedReports: group.consolidatedReports, unitIds: group.units.map(unit => unit.unitId).sort(), version: group.version,
      grants: new Set(group.grants.map(grant => grant.permissionKey as PermissionKey)),
    });
    if (systemKey) systemByKey.set(systemKey, group.id);
  }
  const overrideMap = new Map<string, { grants: Set<PermissionKey>; denies: Set<PermissionKey> }>();
  for (const row of overrides) {
    const entry = overrideMap.get(row.userId) ?? { grants: new Set<PermissionKey>(), denies: new Set<PermissionKey>() };
    (row.effect === 'GRANT' ? entry.grants : entry.denies).add(row.permissionKey as PermissionKey);
    overrideMap.set(row.userId, entry);
  }
  return { tenantId, version, loadedAt: now, groups: groupMap, systemByKey, overrides: overrideMap as Map<string, OverrideData> };
}

export async function getSnapshot(tenantId: string, version: number, now = Date.now()): Promise<TenantSnapshot> {
  const hit = cache.get(tenantId);
  if (hit && hit.version === version && now - hit.loadedAt < TTL_MS) { cache.delete(tenantId); cache.set(tenantId, hit); return hit; }
  const flight = `${tenantId}:${version}`;
  let pending = loading.get(flight);
  if (!pending) { pending = loadSnapshot(tenantId, version, prisma, now).finally(() => loading.delete(flight)); loading.set(flight, pending); }
  const snapshot = await pending;
  cache.delete(tenantId); cache.set(tenantId, snapshot);
  while (cache.size > MAX_TENANTS) cache.delete(cache.keys().next().value as string);
  return snapshot;
}
export const invalidateSnapshot = (tenantId: string) => { cache.delete(tenantId); };
export const clearSnapshotsForTests = () => { cache.clear(); loading.clear(); };
