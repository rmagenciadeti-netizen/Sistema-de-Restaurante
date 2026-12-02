import type { Request } from 'express';
import { prisma } from '../prisma';
import { policyPath } from './policy';

// Answer of a request the access engine refuses. Most refusals are the generic one; RM Inteligência keeps its dedicated message and audit entry
// (the question is never stored), so what the user sees and what the audit trail records did not change when the role gates became permissions.
export type Refusal = { status: number; body: Record<string, unknown> };

export const FINANCE_DENIED = 'Você não possui permissão para consultar informações do módulo Financeiro. Solicite autorização ao administrador responsável.';

export async function refusalFor(req: Request, who: { tenantId: string | null; userId: string; role: string }, decision: { reason: string; permission?: string }): Promise<Refusal> {
  const path = policyPath(req.originalUrl);
  if (path !== null && /^\/intelligence(\/|$)/i.test(path)) {
    try {
      await prisma.auditLog.create({ data: { tenantId: who.tenantId, actorUserId: who.userId, action: 'INTELLIGENCE_ACCESS_DENIED', entityType: 'Intelligence', metadata: { method: req.method, path: path.slice('/intelligence'.length) || '/', role: who.role } } });
    } catch { /* the refusal holds even if the audit write fails */ }
    return { status: 403, body: { message: FINANCE_DENIED, code: 'MODULE_FORBIDDEN', module: 'financial' } };
  }
  return { status: 403, body: { message: 'Insufficient permissions', code: decision.reason === 'denied' ? 'PERMISSION_DENIED' : 'ROUTE_NOT_AUTHORIZED', ...(decision.permission ? { permission: decision.permission } : {}) } };
}
