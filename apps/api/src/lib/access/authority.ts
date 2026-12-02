import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import type { EffectiveAccess } from './effective';
import type { Db } from './registry';
import type { PermissionKey } from './types';

// ---- Hierarchy / anti-escalation ----------------------------------------------------------------------------------------------------------------------
// Authority is measured in permissions: nobody can give what they do not have, and nobody can administer someone who holds everything they hold (or more).
// The full-access group (Administrador) is the only one that outranks everybody; it can be administered only by itself.

// May `actor` hand out every one of these permissions?
export const canGrantAll = (actor: EffectiveAccess, keys: Iterable<string>): boolean => actor.fullAccess || [...keys].every(key => actor.has(key));
export const missingFrom = (actor: EffectiveAccess, keys: Iterable<string>): string[] => (actor.fullAccess ? [] : [...keys].filter(key => !actor.has(key)));

// May `actor` change a user/group whose effective permissions are `target`? Peers (same or larger set) are off limits, which keeps a Gerente from editing
// another Gerente or the Administrador, exactly like the rule that existed before groups ("only administrators change privileged accounts").
export function outranks(actor: EffectiveAccess, target: { fullAccess: boolean; permissions: ReadonlySet<PermissionKey> }): boolean {
  if (actor.fullAccess) return true;
  if (target.fullAccess) return false;
  for (const key of target.permissions) if (!actor.permissions.has(key)) return false;
  return actor.permissions.size > target.permissions.size;
}

// ---- Permission history -------------------------------------------------------------------------------------------------------------------------------

export type AccessActor = { userId: string; name: string | null; tenantId: string; unitId: string | null; source: string; ip: string | null; userAgent: string | null };
export type ChangeEntry = { targetType: 'GROUP' | 'USER'; targetId?: string | null; targetName?: string | null; action: string; permissionKey?: string | null; field?: string | null; previousValue?: string | null; newValue?: string | null };

export function actorFrom(req: Request): AccessActor {
  const auth = req.auth!;
  const forwarded = req.headers['x-forwarded-for'];
  const ip = (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : req.ip) ?? null;
  return { userId: auth.userId, name: auth.name ?? null, tenantId: auth.tenantId!, unitId: auth.homeUnitId ?? auth.unitId, source: auth.client ?? 'WEB', ip, userAgent: (req.headers['user-agent'] ?? '').slice(0, 200) || null };
}

// One row per changed value in the permission history (who, whom/what, which permission, from -> to, where, when) and one summary row in the general audit log.
export async function recordChanges(db: Db, actor: AccessActor, entries: ChangeEntry[], summary: { action: string; entityType: string; entityId?: string | null; metadata?: Prisma.InputJsonValue }): Promise<void> {
  if (entries.length) {
    await db.permissionChangeLog.createMany({
      data: entries.map(entry => ({
        tenantId: actor.tenantId, unitId: actor.unitId, actorUserId: actor.userId, actorName: actor.name, source: actor.source, ip: actor.ip, userAgent: actor.userAgent,
        targetType: entry.targetType, targetId: entry.targetId ?? null, targetName: entry.targetName ?? null, action: entry.action,
        permissionKey: entry.permissionKey ?? null, field: entry.field ?? null, previousValue: entry.previousValue ?? null, newValue: entry.newValue ?? null,
      })),
    });
  }
  await db.auditLog.create({ data: { tenantId: actor.tenantId, actorUserId: actor.userId, action: summary.action, entityType: summary.entityType, entityId: summary.entityId ?? null, metadata: summary.metadata ?? { changes: entries.length } } });
}
