import type { NextFunction, Request, Response } from 'express';
import { UserRole } from '@prisma/client';

export const MANAGEMENT_ROLES: UserRole[] = [UserRole.ADMIN, UserRole.MANAGER];
export const FINANCE_ROLES: UserRole[] = [...MANAGEMENT_ROLES, UserRole.FINANCE];
export const SALES_ROLES: UserRole[] = [...MANAGEMENT_ROLES, UserRole.CASHIER, UserRole.WAITER];
export const ALL_TENANT_ROLES: UserRole[] = Object.values(UserRole).filter(role => role !== UserRole.MASTER_ADMIN);
export const CASH_ROLES: UserRole[] = [...FINANCE_ROLES, UserRole.CASHIER];
export const DELIVERY_ROLES: UserRole[] = [...MANAGEMENT_ROLES, UserRole.CASHIER, UserRole.DELIVERY];
export const PRODUCTION_ROLES: UserRole[] = [...MANAGEMENT_ROLES, UserRole.KITCHEN, UserRole.CASHIER, UserRole.WAITER];

// The role gates below are the legacy baseline. They keep describing, on every route, which roles could use it before the configurable access
// engine (lib/access): that metadata seeds the default permissions of the standard groups and is checked against them by an automated
// equivalence test. At run time requireAuth already applied the engine's decision for the request (group + individual exceptions), so a request
// that carries `req.auth.access` is governed by it alone; the role check only decides for contexts the engine does not cover.
export type LegacyGate = { legacyRoles?: readonly UserRole[]; legacyRead?: readonly UserRole[]; legacyWrite?: readonly UserRole[] };

// MASTER_ADMIN has no tenant context and is rejected by requireTenant, so it is never listed here.
export function requireRoles(...roles: UserRole[]) {
  const gate = (req: Request, res: Response, next: NextFunction) => {
    if (req.auth?.access) return next();
    if (!req.auth || !roles.includes(req.auth.role)) return res.status(403).json({ message: 'Insufficient permissions' });
    return next();
  };
  return Object.assign(gate, { legacyRoles: roles } satisfies LegacyGate);
}

export function allowRead(readRoles: UserRole[], writeRoles: UserRole[]) {
  const read = requireRoles(...readRoles);
  const write = requireRoles(...writeRoles);
  const gate = (req: Request, res: Response, next: NextFunction) => (req.method === 'GET' ? read(req, res, next) : write(req, res, next));
  return Object.assign(gate, { legacyRead: readRoles, legacyWrite: writeRoles } satisfies LegacyGate);
}
