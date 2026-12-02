import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../prisma';
import { PERMISSIONS } from './catalog';

export type Db = PrismaClient | Prisma.TransactionClient;

// Mirrors the permission catalog (code) into the PermissionDefinition table so every grant and exception has referential integrity.
// New permissions are inserted, renamed ones updated and permissions that left the code are flagged `deprecated` (never deleted: history keeps pointing at them).
export async function syncPermissionRegistry(db: Db = prisma): Promise<{ created: number; updated: number; deprecated: number }> {
  const existing = new Map((await db.permissionDefinition.findMany({ select: { key: true, label: true, moduleKey: true, featureKey: true, action: true, deprecated: true } })).map(row => [row.key, row]));
  const missing: Prisma.PermissionDefinitionCreateManyInput[] = [];
  let updated = 0;
  for (const entry of PERMISSIONS.values()) {
    const label = `${entry.label} — ${entry.actionLabel}`;
    const row = existing.get(entry.key);
    if (!row) { missing.push({ key: entry.key, moduleKey: entry.moduleKey, featureKey: entry.feature, action: entry.action, label }); continue; }
    if (row.label !== label || row.moduleKey !== entry.moduleKey || row.deprecated) {
      await db.permissionDefinition.update({ where: { key: entry.key }, data: { label, moduleKey: entry.moduleKey, deprecated: false } }); updated++;
    }
  }
  if (missing.length) await db.permissionDefinition.createMany({ data: missing, skipDuplicates: true });
  const gone = [...existing.values()].filter(row => !row.deprecated && !PERMISSIONS.has(row.key as never)).map(row => row.key);
  if (gone.length) await db.permissionDefinition.updateMany({ where: { key: { in: gone } }, data: { deprecated: true } });
  return { created: missing.length, updated, deprecated: gone.length };
}

let ensured: Promise<void> | null = null;
// Once per process (startup, first group creation, first restaurant provisioning); a failure is not cached so the next call retries.
export function ensurePermissionRegistry(): Promise<void> {
  ensured ??= syncPermissionRegistry().then(() => undefined).catch(error => { ensured = null; throw error; });
  return ensured;
}
export const resetPermissionRegistryForTests = () => { ensured = null; };
