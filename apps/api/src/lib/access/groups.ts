import { Prisma } from '@prisma/client';
import type { UserRole } from '@prisma/client';
import { prisma } from '../prisma';
import { defaultPermissionsFor, SYSTEM_GROUPS } from './presets';
import { ensurePermissionRegistry } from './registry';
import type { Db } from './registry';
import { SYSTEM_GROUP_KEYS } from './types';

// Every access change moves the restaurant's version in the same transaction; the API compares it on each request and re-reads the permissions when it changed.
export async function bumpAccessVersion(db: Db, tenantId: string): Promise<number> {
  return (await db.tenant.update({ where: { id: tenantId }, data: { accessVersion: { increment: 1 } }, select: { accessVersion: true } })).accessVersion;
}

export type EnsureResult = { created: number; linked: number; version: number | null };

async function ensureInside(client: Db, tenantId: string): Promise<EnsureResult> {
  const existing = await client.permissionGroup.findMany({ where: { tenantId, systemKey: { not: null } }, select: { id: true, systemKey: true } });
  const ids = new Map(existing.map(group => [group.systemKey!, group.id]));
  let created = 0;
  for (const key of SYSTEM_GROUP_KEYS) {
    if (ids.has(key)) continue;
    const definition = SYSTEM_GROUPS[key];
    const group = await client.permissionGroup.create({
      data: { tenantId, name: definition.name, description: definition.description, color: definition.color, icon: definition.icon, systemKey: key, baseRole: definition.baseRole as UserRole, fullAccess: definition.fullAccess, sortOrder: definition.sortOrder },
      select: { id: true },
    });
    const grants = defaultPermissionsFor(key);
    if (grants.length) await client.permissionGroupGrant.createMany({ data: grants.map(permissionKey => ({ groupId: group.id, permissionKey })) });
    ids.set(key, group.id); created++;
  }
  // Users that never had a group (everyone, before the access engine) join the standard group of their role; nobody's access changes.
  let linked = 0;
  for (const key of SYSTEM_GROUP_KEYS) linked += (await client.user.updateMany({ where: { tenantId, permissionGroupId: null, role: key as UserRole }, data: { permissionGroupId: ids.get(key)! } })).count;
  const version = created + linked > 0 ? await bumpAccessVersion(client, tenantId) : null;
  return { created, linked, version };
}

const inflight = new Map<string, Promise<EnsureResult>>();
// Creates the nine standard groups of a restaurant that does not have them yet and links its existing users. Idempotent and safe to call concurrently.
// Pass a transaction client to run inside the caller's transaction (restaurant provisioning); otherwise it opens its own.
export async function ensureSystemGroups(tenantId: string, db?: Db): Promise<EnsureResult> {
  await ensurePermissionRegistry();
  if (db && !('$transaction' in db)) return ensureInside(db, tenantId);
  const pending = inflight.get(tenantId);
  if (pending) return pending;
  const run = (async () => {
    for (let attempt = 0; ; attempt++) {
      try { return await prisma.$transaction(tx => ensureInside(tx, tenantId), { timeout: 30_000 }); }
      catch (error) {
        // Another instance created the groups at the same time (unique tenant + system key): the second pass only links what is left.
        if (attempt < 2 && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue;
        throw error;
      }
    }
  })().finally(() => inflight.delete(tenantId));
  inflight.set(tenantId, run);
  return run;
}
