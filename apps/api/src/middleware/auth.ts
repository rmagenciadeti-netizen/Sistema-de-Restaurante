import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { UserRole, UserStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { effectiveModules, globallyBlockedModules, licenseDenial } from '../lib/licensing';
import { resolveUnit, type EffectiveAccess } from '../lib/access/effective';
import { decide, isConsolidatedPermission } from '../lib/access/policy';
import { refusalFor } from '../lib/access/denials';
import { accessForUser, snapshotOf } from '../lib/access/resolve';
import { csrfHeaderMatches, isMutating, requestOriginAllowed, sessionToken, setSessionCookies } from '../lib/session-cookie';

// Claims signed into the access token; the rest of AuthContext is resolved from the database on every request.
export type TokenClaims = { userId: string; tenantId: string | null; unitId: string | null; role: UserRole; authVersion?: number; mfaAuthenticated?: boolean; client?: 'DESKTOP' | 'DEVICE' | 'API' };
// `unitId` is the unit this request works in (after the group's unit scope); `homeUnitId` is the unit the user is bound to; `access` holds the effective permissions.
export type AuthContext = TokenClaims & { authVersion?: number; name?: string; homeUnitId?: string | null; groupId?: string | null; access?: EffectiveAccess; modules?: string[] };
export type ScopedTokenPurpose = 'master_mfa_setup' | 'master_mfa_login';
export type ScopedTokenClaims = { userId: string; authVersion: number };
declare global { namespace Express { interface Request { auth?: AuthContext } } }
const secret = () => { const value = process.env.JWT_SECRET; if (!value || value.length < 32) throw new Error('JWT_SECRET must be set to at least 32 characters'); return value; };
// Development-only escape hatch; never honored when NODE_ENV=production.
export const devMfaDisabled = () => process.env.DEV_DISABLE_MFA === 'true' && process.env.NODE_ENV !== 'production';
export function signAccessToken(payload: TokenClaims): string { return jwt.sign(payload, secret(), { expiresIn: '8h', issuer: 'rm-restaurant-api' }); }
export function signScopedToken(userId: string, purpose: ScopedTokenPurpose, authVersion: number): string {
  return jwt.sign({ userId, purpose, authVersion }, secret(), { expiresIn: purpose === 'master_mfa_setup' ? '10m' : '5m', issuer: 'rm-restaurant-api' });
}
export function verifyScopedToken(token: string, purpose: ScopedTokenPurpose): ScopedTokenClaims | null {
  try {
    const claims = jwt.verify(token, secret(), { issuer: 'rm-restaurant-api' }) as { userId?: unknown; purpose?: unknown; authVersion?: unknown };
    return claims.purpose === purpose && typeof claims.userId === 'string' && typeof claims.authVersion === 'number' && Number.isInteger(claims.authVersion)
      ? { userId: claims.userId, authVersion: claims.authVersion }
      : null;
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) return null;
    throw error;
  }
}
// Identifies the caller of a request for rate limiting without touching the database: a verified, non-scoped access token yields the user id.
// Unverifiable tokens return null, so forged tokens cannot be used to spread requests over many buckets.
export function sessionRateKey(req: Request): string | null {
  const token = sessionToken(req)?.token; if (!token) return null;
  try {
    const verified = jwt.verify(token, secret(), { issuer: 'rm-restaurant-api' }) as { userId?: unknown; purpose?: unknown };
    return !verified.purpose && typeof verified.userId === 'string' ? `user:${verified.userId}` : null;
  } catch { return null; }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Effective access of a user: the group the user was given, or the standard group of the user's role, plus the individual exceptions.
// A restaurant that does not have its standard groups yet gets them (once), so every user, old or new, always resolves to a group.
async function accessOf(tenantId: string, version: number, user: { id: string; role: UserRole; permissionGroupId: string | null }): Promise<EffectiveAccess> {
  return accessForUser(await snapshotOf(tenantId, version), user);
}
// "Último acesso" without a write on every request: at most once every few minutes per user and process, and without touching User.updatedAt.
const touched = new Map<string, number>();
function touchLastAccess(userId: string, now = Date.now()) {
  if ((touched.get(userId) ?? 0) > now - 5 * 60_000) return;
  if (touched.size > 5000) touched.clear();
  touched.set(userId, now);
  void prisma.$executeRaw`UPDATE "User" SET "lastAccessAt" = NOW() WHERE "id" = ${userId}`.catch(() => touched.delete(userId));
}
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const session = sessionToken(req); if (!session) return res.status(401).json({ message: 'Authentication required' });
  const { token, viaCookie } = session;
  let claims: TokenClaims;
  let tokenExp = 0;
  try {
    const verified = jwt.verify(token, secret(), { issuer: 'rm-restaurant-api' }) as TokenClaims & { purpose?: string; exp?: number };
    if (verified.purpose) return res.status(401).json({ message: 'Scoped authentication token cannot access this route' });
    claims = verified;
    tokenExp = typeof verified.exp === 'number' ? verified.exp : 0;
    if (!claims || typeof claims.userId !== 'string') return res.status(401).json({ message: 'Invalid or expired token' });
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) return res.status(401).json({ message: 'Invalid or expired token' });
    return next(error);
  }
  // Cross-site requests never carry the CSRF header (double submit against the readable cookie) and carry a foreign Origin, so cookie-authenticated writes need both.
  if (viaCookie && isMutating(req) && (!csrfHeaderMatches(req) || !requestOriginAllowed(req))) {
    return res.status(403).json({ message: 'CSRF token missing or invalid', code: 'CSRF_INVALID' });
  }
  try {
    let tenantModules: string[] | undefined;
    const user = await prisma.user.findUnique({ where: { id: claims.userId }, select: { id: true, name: true, tenantId: true, unitId: true, role: true, status: true, authVersion: true, mustChangePassword: true, mfaEnabled: true, permissionGroupId: true, tenant: { select: { status: true, accessVersion: true, license: { select: { status: true, validUntil: true, graceDays: true } }, modules: { select: { moduleKey: true, blocked: true, startsAt: true, endsAt: true } } } } } });
    if (!user || user.status !== UserStatus.ACTIVE) return res.status(401).json({ message: 'Invalid or inactive account' });
    if ((claims.authVersion ?? 0) !== user.authVersion) return res.status(401).json({ message: 'Session expired; sign in again' });
    if (user.role === UserRole.MASTER_ADMIN && !devMfaDisabled()) {
      if (!user.mfaEnabled) return res.status(403).json({ message: 'Master MFA enrollment required' });
      if (claims.mfaAuthenticated !== true) return res.status(403).json({ message: 'Master MFA verification required' });
    }
    if (user.role !== UserRole.MASTER_ADMIN && (!user.tenantId || !user.tenant || !['ACTIVE', 'TRIAL'].includes(user.tenant.status))) return res.status(403).json({ message: 'Tenant is not active' });
    if (user.role !== UserRole.MASTER_ADMIN && user.tenant) {
      const blocked = await globallyBlockedModules(async () => (await prisma.saaSModule.findMany({ where: { blocked: true }, select: { key: true } })).map(item => item.key));
      const effective = effectiveModules(user.tenant.modules, blocked);
      const denial = licenseDenial(user.tenant.license, effective, req.originalUrl);
      if (denial) return res.status(403).json({ message: denial });
      // A tenant without a license row predates licensing: it stays unrestricted, so the submodule guard follows
      // the same rule (no list = everything allowed).
      tenantModules = user.tenant.license ? effective : undefined;
    }
    const path = req.originalUrl.split('?')[0];
    if (user.mustChangePassword && path !== '/api/v1/auth/change-password' && path !== '/api/v1/auth/logout' && path !== '/api/v1/auth/refresh') return res.status(403).json({ message: 'Password change required' });
    // Sliding renewal: a valid session used in its last two hours gets a fresh HttpOnly cookie (and CSRF cookie) without exposing the token to scripts.
    const renewSession = () => { if (viaCookie && tokenExp && tokenExp * 1000 - Date.now() < 2 * 60 * 60 * 1000) setSessionCookies(req, res, signAccessToken({ userId: claims.userId, tenantId: claims.tenantId, unitId: claims.unitId, role: claims.role, authVersion: user.authVersion, ...(claims.mfaAuthenticated === true ? { mfaAuthenticated: true } : {}), ...(claims.client ? { client: claims.client } : {}) })); };
    if (user.role === UserRole.MASTER_ADMIN || !user.tenantId || !user.tenant) { req.auth = { userId: user.id, name: user.name, tenantId: user.tenantId, unitId: user.unitId, homeUnitId: user.unitId, role: user.role, authVersion: user.authVersion, modules: tenantModules, client: claims.client }; renewSession(); return next(); }
    // Access engine: effective permissions of the user (group + individual exceptions), unit scope and the permission the route needs.
    const access = await accessOf(user.tenantId, user.tenant.accessVersion, user);
    res.setHeader('X-Access-Version', String(access.version));
    const decision = decide(access, { method: req.method, originalUrl: req.originalUrl, query: req.query, body: req.body });
    if (!decision.allowed) { const refusal = await refusalFor(req, { tenantId: user.tenantId, userId: user.id, role: user.role }, decision); return res.status(refusal.status).json(refusal.body); }
    let unitId = user.unitId;
    if (decision.reason !== 'universal') {
      const streamQueryUnit = req.method === 'GET' && /(?:^|\/)(?:stream|live)$/.test(req.path) && typeof req.query.unitId === 'string' ? req.query.unitId : null;
      const requested = req.header('x-unit-id') ?? streamQueryUnit;
      const unit = resolveUnit(access.units, user.unitId, requested && UUID.test(requested) ? requested : null, req.method, isConsolidatedPermission(decision.permission));
      if (!unit.ok) return res.status(403).json({ message: unit.message, code: 'UNIT_NOT_ALLOWED' });
      unitId = unit.unitId;
    }
    touchLastAccess(user.id);
    req.auth = { userId: user.id, name: user.name, tenantId: user.tenantId, unitId, homeUnitId: user.unitId, role: user.role, authVersion: user.authVersion, groupId: access.groupId, access, modules: tenantModules, client: claims.client }; renewSession(); return next();
  } catch (error) { return next(error); }
}
export function requireMaster(req: Request, res: Response, next: NextFunction) { if (req.auth?.role !== UserRole.MASTER_ADMIN) return res.status(403).json({ message: 'Master administrator access required' }); return next(); }
export function requireTenant(req: Request, res: Response, next: NextFunction) { if (!req.auth?.tenantId) return res.status(403).json({ message: 'Tenant context required' }); return next(); }
