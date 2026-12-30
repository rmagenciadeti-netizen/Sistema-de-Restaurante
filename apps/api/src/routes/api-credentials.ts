import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { MANAGEMENT_ROLES, requireRoles } from '../lib/permissions';
import { API_MODES, API_SCOPES, API_SCOPE_KEYS, apiRequestContext, generateApiKey, sendApiError } from '../lib/api-credentials';

// Developer portal backend: issue, rotate and revoke scoped partner keys, and expose usage/call logs. The secret is returned only on creation/rotation.
export const apiCredentialRoutes = Router();
apiCredentialRoutes.use(apiRequestContext);
apiCredentialRoutes.use(requireAuth, requireTenant, requireRoles(...MANAGEMENT_ROLES));

const publicSelect = { id: true, name: true, keyPrefix: true, mode: true, scopes: true, unitId: true, active: true, expiresAt: true, revokedAt: true, lastUsedAt: true, rateLimitPerMin: true, createdByUserId: true, createdAt: true, updatedAt: true } as const;

const scopeSchema = z.string().refine(value => API_SCOPE_KEYS.includes(value), 'Escopo inválido');
const createSchema = z.object({
  name: z.string().trim().min(2).max(80),
  mode: z.enum(API_MODES).default('LIVE'),
  scopes: z.array(scopeSchema).min(1).max(API_SCOPE_KEYS.length),
  unitId: z.string().uuid().nullable().optional(),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  rateLimitPerMin: z.number().int().min(10).max(1000).default(120),
}).strict();
const patchSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  scopes: z.array(scopeSchema).min(1).max(API_SCOPE_KEYS.length).optional(),
  rateLimitPerMin: z.number().int().min(10).max(1000).optional(),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  active: z.boolean().optional(),
}).strict();

const validateUnit = async (tenantId: string, unitId: string | null | undefined) => !unitId || Boolean(await prisma.unit.findFirst({ where: { id: unitId, tenantId }, select: { id: true } }));

apiCredentialRoutes.get('/', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [items, grouped, groupedErrors] = await Promise.all([
      prisma.apiCredential.findMany({ where: { tenantId }, select: publicSelect, orderBy: { createdAt: 'desc' } }),
      prisma.apiRequestLog.groupBy({ by: ['credentialId'], where: { tenantId, createdAt: { gte: since } }, _count: { _all: true } }),
      prisma.apiRequestLog.groupBy({ by: ['credentialId'], where: { tenantId, createdAt: { gte: since }, status: { gte: 400 } }, _count: { _all: true } }),
    ]);
    return res.json({
      items: items.map(item => ({ ...item, usage: { calls24h: grouped.find(row => row.credentialId === item.id)?._count._all ?? 0, errors24h: groupedErrors.find(row => row.credentialId === item.id)?._count._all ?? 0 } })),
      scopes: API_SCOPES, modes: API_MODES, openApiUrl: '/api/v1/open/openapi.json', apiBasePath: '/api/v1/open/v1',
    });
  } catch (error) { return next(error); }
});

apiCredentialRoutes.post('/', async (req, res, next) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return sendApiError(res, 400, 'VALIDATION_FAILED', 'Dados inválidos.', parsed.error.flatten());
    const tenantId = req.auth!.tenantId!;
    const { name, mode, scopes, unitId, expiresAt, rateLimitPerMin } = parsed.data;
    if (!(await validateUnit(tenantId, unitId))) return sendApiError(res, 404, 'UNIT_NOT_FOUND', 'Unidade não encontrada.');
    if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) return sendApiError(res, 400, 'VALIDATION_FAILED', 'A validade deve estar no futuro.');
    const generated = generateApiKey(mode);
    const credential = await prisma.$transaction(async tx => {
      const created = await tx.apiCredential.create({ data: { tenantId, name, mode, scopes: [...new Set(scopes)], unitId: unitId ?? null, expiresAt: expiresAt ? new Date(expiresAt) : null, rateLimitPerMin, keyHash: generated.keyHash, keyPrefix: generated.keyPrefix, createdByUserId: req.auth!.userId }, select: publicSelect });
      await tx.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'API_CREDENTIAL_CREATED', entityType: 'ApiCredential', entityId: created.id, metadata: { name, mode, scopes: created.scopes, unitId: created.unitId, rateLimitPerMin } } });
      return created;
    });
    return res.status(201).json({ credential, key: generated.key });
  } catch (error) { return next(error); }
});

apiCredentialRoutes.get('/usage', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [credentials, totals, errors] = await Promise.all([
      prisma.apiCredential.findMany({ where: { tenantId }, select: { id: true, name: true, lastUsedAt: true, active: true } }),
      prisma.apiRequestLog.groupBy({ by: ['credentialId'], where: { tenantId, createdAt: { gte: since } }, _count: { _all: true }, _avg: { latencyMs: true } }),
      prisma.apiRequestLog.groupBy({ by: ['credentialId'], where: { tenantId, createdAt: { gte: since }, status: { gte: 400 } }, _count: { _all: true } }),
    ]);
    const items = credentials.map(item => {
      const total = totals.find(row => row.credentialId === item.id);
      return { credentialId: item.id, name: item.name, active: item.active, lastUsedAt: item.lastUsedAt, calls24h: total?._count._all ?? 0, errors24h: errors.find(row => row.credentialId === item.id)?._count._all ?? 0, avgLatencyMs: total?._avg.latencyMs ? Math.round(total._avg.latencyMs) : null };
    });
    return res.json({ windowHours: 24, items, totals: { calls24h: items.reduce((sum, item) => sum + item.calls24h, 0), errors24h: items.reduce((sum, item) => sum + item.errors24h, 0) } });
  } catch (error) { return next(error); }
});

apiCredentialRoutes.patch('/:id', async (req, res, next) => {
  try {
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) return sendApiError(res, 400, 'VALIDATION_FAILED', 'Dados inválidos.', parsed.error.flatten());
    const tenantId = req.auth!.tenantId!;
    const current = await prisma.apiCredential.findFirst({ where: { id: req.params.id, tenantId }, select: { id: true } });
    if (!current) return sendApiError(res, 404, 'CREDENTIAL_NOT_FOUND', 'Credencial não encontrada.');
    const { name, scopes, rateLimitPerMin, expiresAt, active } = parsed.data;
    if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) return sendApiError(res, 400, 'VALIDATION_FAILED', 'A validade deve estar no futuro.');
    const credential = await prisma.$transaction(async tx => {
      const updated = await tx.apiCredential.update({
        where: { id: current.id },
        data: { ...(name !== undefined ? { name } : {}), ...(scopes !== undefined ? { scopes: [...new Set(scopes)] } : {}), ...(rateLimitPerMin !== undefined ? { rateLimitPerMin } : {}), ...(expiresAt !== undefined ? { expiresAt: expiresAt ? new Date(expiresAt) : null } : {}), ...(active !== undefined ? { active, ...(active ? { revokedAt: null } : { revokedAt: new Date() }) } : {}) },
        select: publicSelect,
      });
      await tx.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'API_CREDENTIAL_UPDATED', entityType: 'ApiCredential', entityId: updated.id, metadata: { fields: Object.keys(parsed.data) } } });
      return updated;
    });
    return res.json({ credential });
  } catch (error) { return next(error); }
});

apiCredentialRoutes.post('/:id/rotate', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const current = await prisma.apiCredential.findFirst({ where: { id: req.params.id, tenantId }, select: { id: true, mode: true } });
    if (!current) return sendApiError(res, 404, 'CREDENTIAL_NOT_FOUND', 'Credencial não encontrada.');
    if (current.mode !== 'LIVE' && current.mode !== 'TEST') return sendApiError(res, 400, 'VALIDATION_FAILED', 'Modo de credencial inválido.');
    const generated = generateApiKey(current.mode);
    const credential = await prisma.$transaction(async tx => {
      const updated = await tx.apiCredential.update({ where: { id: current.id }, data: { keyHash: generated.keyHash, keyPrefix: generated.keyPrefix, active: true, revokedAt: null }, select: publicSelect });
      await tx.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'API_CREDENTIAL_ROTATED', entityType: 'ApiCredential', entityId: updated.id, metadata: { keyPrefix: updated.keyPrefix } } });
      return updated;
    });
    return res.json({ credential, key: generated.key });
  } catch (error) { return next(error); }
});

apiCredentialRoutes.post('/:id/revoke', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const current = await prisma.apiCredential.findFirst({ where: { id: req.params.id, tenantId }, select: { id: true, active: true } });
    if (!current) return sendApiError(res, 404, 'CREDENTIAL_NOT_FOUND', 'Credencial não encontrada.');
    const credential = await prisma.$transaction(async tx => {
      const updated = await tx.apiCredential.update({ where: { id: current.id }, data: { active: false, revokedAt: new Date() }, select: publicSelect });
      await tx.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'API_CREDENTIAL_REVOKED', entityType: 'ApiCredential', entityId: updated.id, metadata: { keyPrefix: updated.keyPrefix } } });
      return updated;
    });
    return res.json({ credential });
  } catch (error) { return next(error); }
});

apiCredentialRoutes.get('/:id/logs', async (req, res, next) => {
  try {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), errorsOnly: z.enum(['true', 'false']).optional() }).safeParse(req.query);
    if (!query.success) return sendApiError(res, 400, 'VALIDATION_FAILED', 'Parâmetros inválidos.', query.error.flatten());
    const tenantId = req.auth!.tenantId!;
    const current = await prisma.apiCredential.findFirst({ where: { id: req.params.id, tenantId }, select: { id: true } });
    if (!current) return sendApiError(res, 404, 'CREDENTIAL_NOT_FOUND', 'Credencial não encontrada.');
    const items = await prisma.apiRequestLog.findMany({
      where: { tenantId, credentialId: current.id, ...(query.data.errorsOnly === 'true' ? { status: { gte: 400 } } : {}) },
      select: { id: true, method: true, path: true, status: true, latencyMs: true, errorCode: true, requestId: true, createdAt: true },
      orderBy: { createdAt: 'desc' }, take: query.data.limit,
    });
    return res.json({ items, meta: { limit: query.data.limit } });
  } catch (error) { return next(error); }
});
