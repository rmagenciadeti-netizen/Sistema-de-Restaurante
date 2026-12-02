import { prisma } from '../prisma';
import { clearSnapshotsForTests } from './snapshot';
import { defaultPermissionsFor, SYSTEM_GROUPS } from './presets';
import { SYSTEM_GROUP_KEYS } from './types';

// For unit tests that fake `prisma` and call authenticated routes without a database: every restaurant "has" the nine standard groups with their default
// permissions (what a real restaurant gets on first use), nobody has individual exceptions, and the last-access write is a no-op.
// Returns a function that puts the real methods back.
export function installStandardGroups(db: typeof prisma = prisma): () => void {
  const original = { groups: db.permissionGroup.findMany, overrides: db.userPermissionOverride.findMany, raw: db.$executeRaw };
  const rows = SYSTEM_GROUP_KEYS.map(key => ({
    id: `standard-${key}`, name: SYSTEM_GROUPS[key].name, color: SYSTEM_GROUPS[key].color, icon: SYSTEM_GROUPS[key].icon, systemKey: key, baseRole: SYSTEM_GROUPS[key].baseRole, fullAccess: SYSTEM_GROUPS[key].fullAccess, active: true,
    unitScope: 'ALL_UNITS', crossUnitRead: false, consolidatedReports: false, version: 1, units: [], grants: defaultPermissionsFor(key).map(permissionKey => ({ permissionKey })),
  }));
  (db.permissionGroup as { findMany: unknown }).findMany = async () => rows;
  (db.userPermissionOverride as { findMany: unknown }).findMany = async () => [];
  (db as { $executeRaw: unknown }).$executeRaw = (() => Promise.resolve(0)) as never;
  clearSnapshotsForTests();
  return () => {
    (db.permissionGroup as { findMany: unknown }).findMany = original.groups;
    (db.userPermissionOverride as { findMany: unknown }).findMany = original.overrides;
    (db as { $executeRaw: unknown }).$executeRaw = original.raw;
    clearSnapshotsForTests();
  };
}
