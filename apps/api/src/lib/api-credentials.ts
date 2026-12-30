import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from './prisma';

// Partner Open API: keys are generated once, stored only as a SHA-256 hash plus a short visible prefix, and every call is logged for the developer portal.
export const API_SCOPES = [
  { key: 'catalog:read', label: 'Produtos e categorias' },
  { key: 'stock:read', label: 'Estoque' },
  { key: 'orders:read', label: 'Pedidos' },
  { key: 'customers:read', label: 'Clientes' },
  { key: 'payments:read', label: 'Pagamentos' },
  { key: 'deliveries:read', label: 'Entregas' },
  { key: 'units:read', label: 'Unidades' },
  { key: 'reports:read', label: 'Relatórios de vendas' },
] as const;
export type ApiScope = typeof API_SCOPES[number]['key'];
export const API_SCOPE_KEYS: readonly string[] = API_SCOPES.map(scope => scope.key);
export const API_MODES = ['LIVE', 'TEST'] as const;
export type ApiMode = typeof API_MODES[number];

export const hashApiKey = (key: string) => createHash('sha256').update(key).digest('hex');

export function generateApiKey(mode: ApiMode) {
  const key = `rm_${mode.toLowerCase()}_${randomBytes(24).toString('base64url')}`;
  return { key, keyPrefix: key.slice(0, 14), keyHash: hashApiKey(key) };
}

export type ApiCredentialContext = {
  id: string;
  tenantId: string;
  unitId: string | null;
  scopes: string[];
  mode: string;
  rateLimitPerMin: number;
};

export type ApiRequestContext = {
  requestId: string;
  startedAt: bigint;
  credential?: ApiCredentialContext;
  errorCode?: string;
};

export const getApiContext = (res: Response): ApiRequestContext => res.locals.apiContext as ApiRequestContext;

export function sendApiError(res: Response, status: number, code: string, message: string, details?: unknown) {
  const context = getApiContext(res);
  if (context) context.errorCode = code;
  return res.status(status).json({ error: { code, message, ...(details !== undefined ? { details } : {}) }, requestId: context?.requestId ?? null });
}

// Assigns the request id (echoed as X-Request-Id) and start time used by the response log written by requireApiKey.
export function apiRequestContext(req: Request, res: Response, next: NextFunction) {
  const requestId = (typeof req.headers['x-request-id'] === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(req.headers['x-request-id'])) ? req.headers['x-request-id'] : randomUUID();
  res.locals.apiContext = { requestId, startedAt: process.hrtime.bigint() } satisfies ApiRequestContext;
  res.setHeader('X-Request-Id', requestId);
  res.setHeader('Cache-Control', 'no-store');
  return next();
}

const readKey = (req: Request): string | null => {
  const header = req.headers['x-api-key'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  const authorization = req.headers.authorization;
  if (typeof authorization === 'string') {
    const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
    if (match) return match[1];
  }
  return null;
};

// Authenticates the partner key, enforces expiry/revocation, per-key rate limit and scope, and records the call (status, latency, error code).
export function requireApiKey(scope?: ApiScope) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const context = getApiContext(res);
    try {
      const raw = readKey(req);
      if (!raw || !/^rm_(live|test)_[A-Za-z0-9_-]{20,}$/.test(raw)) {
        return sendApiError(res, 401, 'UNAUTHENTICATED', 'Informe uma chave de API válida no cabeçalho X-API-Key (ou Authorization: Bearer).');
      }
      const credential = await prisma.apiCredential.findUnique({ where: { keyHash: hashApiKey(raw) }, select: { id: true, tenantId: true, unitId: true, scopes: true, mode: true, active: true, expiresAt: true, revokedAt: true, rateLimitPerMin: true } });
      if (!credential) return sendApiError(res, 401, 'INVALID_CREDENTIAL', 'Chave de API inválida.');
      if (!credential.active || credential.revokedAt) return sendApiError(res, 401, 'CREDENTIAL_REVOKED', 'Chave de API revogada.');
      if (credential.expiresAt && credential.expiresAt.getTime() <= Date.now()) return sendApiError(res, 401, 'CREDENTIAL_EXPIRED', 'Chave de API expirada.');

      const requestContext: ApiCredentialContext = { id: credential.id, tenantId: credential.tenantId, unitId: credential.unitId, scopes: credential.scopes, mode: credential.mode, rateLimitPerMin: credential.rateLimitPerMin };
      context.credential = requestContext;
      res.setHeader('X-API-Mode', credential.mode);

      const since = new Date(Date.now() - 60_000);
      const recent = await prisma.apiRequestLog.count({ where: { credentialId: credential.id, createdAt: { gte: since } } });
      res.on('finish', () => {
        const latencyMs = Math.max(0, Math.round(Number(process.hrtime.bigint() - context.startedAt) / 1e6));
        const path = req.originalUrl.split('?')[0];
        const errorCode = context.errorCode ?? (res.statusCode >= 400 ? `HTTP_${res.statusCode}` : null);
        void prisma.apiRequestLog.create({ data: { tenantId: credential.tenantId, credentialId: credential.id, method: req.method, path, status: res.statusCode, latencyMs, errorCode, requestId: context.requestId } }).catch(() => undefined);
        void prisma.apiCredential.update({ where: { id: credential.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
        console.log(JSON.stringify({ level: 'info', service: 'partner-api', requestId: context.requestId, credentialId: credential.id, method: req.method, path, status: res.statusCode, latencyMs }));
      });

      if (recent >= credential.rateLimitPerMin) {
        res.setHeader('Retry-After', '60');
        res.setHeader('X-RateLimit-Limit', String(credential.rateLimitPerMin));
        res.setHeader('X-RateLimit-Remaining', '0');
        return sendApiError(res, 429, 'RATE_LIMITED', `Limite de ${credential.rateLimitPerMin} chamadas por minuto atingido para esta chave.`);
      }
      res.setHeader('X-RateLimit-Limit', String(credential.rateLimitPerMin));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, credential.rateLimitPerMin - recent - 1)));

      if (scope && !credential.scopes.includes(scope)) {
        return sendApiError(res, 403, 'INSUFFICIENT_SCOPE', `A chave não possui o escopo necessário (${scope}).`, { requiredScope: scope });
      }
      return next();
    } catch (error) { return next(error); }
  };
}
