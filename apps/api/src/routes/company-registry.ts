import { Router, type NextFunction, type Request, type Response } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireMaster } from '../middleware/auth';
import { createAttemptLimiter } from '../lib/attempt-limiter';
import { cnpjLookupStatus, CnpjLookupError, lookupCnpj } from '../lib/cnpj-lookup';
import { emailConfigured } from '../lib/contracts/mailer';
import { getRegistry, RegistryError, registryInput, saveRegistry } from '../lib/contracts/registry';
import { commercialProblems, computeTerms, loyaltyPenalty, saveCommercialTerms, serializeTermsRow, termsInput, termsProblem, ymd } from '../lib/contracts/terms';
import { readiness } from '../lib/contracts/context';
import { getTemplate } from '../lib/contracts/template';

// Master-only registry of the companies: Receita Federal data, legal representative, finance contact and negotiated commercial conditions.
export const companyRegistryRoutes = Router();
companyRegistryRoutes.use(requireAuth, requireMaster);

// Each lookup spends a call of a public service with its own quota: a handful per administrator every few minutes is plenty.
const lookupLimiter = createAttemptLimiter(20, 10 * 60 * 1000);
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

function fail(error: unknown, res: Response, next: NextFunction) {
  if (error instanceof CnpjLookupError) return res.status(error.status).json({ message: error.message, code: error.code, manual: error.code !== 'INVALID' });
  if (error instanceof RegistryError) return res.status(error.status).json({ message: error.message });
  return next(error);
}
const route = (handler: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response, next: NextFunction) => { try { await handler(req, res); } catch (error) { fail(error, res, next); } };

companyRegistryRoutes.get('/status', route(async (_req, res) => {
  const template = await getTemplate(prisma);
  res.json({ cnpjLookup: cnpjLookupStatus(), email: { configured: emailConfigured() }, template: { approved: template.approved, version: template.version } });
}));

companyRegistryRoutes.post('/cnpj-lookup', route(async (req, res) => {
  const parsed = z.object({ cnpj: z.string().trim().min(1).max(30) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Informe o CNPJ.' });
  const key = req.auth!.userId;
  if (lookupLimiter.blockedFor(key) > 0) return res.status(429).json({ message: 'Muitas consultas de CNPJ em pouco tempo. Aguarde alguns minutos ou preencha os dados manualmente.', code: 'RATE_LIMITED', manual: true });
  lookupLimiter.fail(key);
  const result = await lookupCnpj(parsed.data.cnpj);
  await prisma.auditLog.create({ data: { actorUserId: req.auth!.userId, action: 'CNPJ_LOOKUP', entityType: 'Company', entityId: null, metadata: json({ cnpj: result.cnpj, sources: result.sources }) } });
  return res.json(result);
}));

async function tenantOr404(id: string, res: Response) {
  const tenant = await prisma.tenant.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!tenant) res.status(404).json({ message: 'Empresa não encontrada.' });
  return tenant;
}

companyRegistryRoutes.get('/:tenantId', route(async (req, res) => {
  const registry = await getRegistry(prisma, req.params.tenantId);
  if (!registry) return res.status(404).json({ message: 'Empresa não encontrada.' });
  return res.json({ registry });
}));

companyRegistryRoutes.put('/:tenantId', route(async (req, res) => {
  if (!(await tenantOr404(req.params.tenantId, res))) return;
  const parsed = registryInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message ?? 'Dados inválidos.', errors: parsed.error.flatten() });
  const changed = await prisma.$transaction(async tx => {
    const fields = await saveRegistry(tx, req.params.tenantId, parsed.data);
    // Only the names of the changed fields are audited: CPF/RG and the other values never reach the log.
    if (fields.length > 0) await tx.auditLog.create({ data: { tenantId: req.params.tenantId, actorUserId: req.auth!.userId, action: 'COMPANY_REGISTRY_UPDATED', entityType: 'Tenant', entityId: req.params.tenantId, metadata: json({ changed: fields }) } });
    return fields;
  });
  return res.json({ registry: await getRegistry(prisma, req.params.tenantId), changedFields: changed });
}));

async function termsResponse(tenantId: string) {
  const row = await prisma.tenantCommercialTerms.findUnique({ where: { tenantId } });
  const { terms, hasLicense } = await computeTerms(prisma, tenantId);
  return { terms: serializeTermsRow(row), computed: terms, hasLicense, problems: commercialProblems(terms, hasLicense) };
}

companyRegistryRoutes.get('/:tenantId/commercial-terms', route(async (req, res) => {
  if (!(await tenantOr404(req.params.tenantId, res))) return;
  return res.json(await termsResponse(req.params.tenantId));
}));

companyRegistryRoutes.put('/:tenantId/commercial-terms', route(async (req, res) => {
  if (!(await tenantOr404(req.params.tenantId, res))) return;
  const parsed = termsInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message ?? 'Dados inválidos.', errors: parsed.error.flatten() });
  const current = serializeTermsRow(await prisma.tenantCommercialTerms.findUnique({ where: { tenantId: req.params.tenantId } }));
  const problem = termsProblem(parsed.data, current);
  if (problem) return res.status(400).json({ message: problem });
  await prisma.$transaction(async tx => {
    await saveCommercialTerms(tx, req.params.tenantId, parsed.data);
    await tx.auditLog.create({ data: { tenantId: req.params.tenantId, actorUserId: req.auth!.userId, action: 'COMMERCIAL_TERMS_UPDATED', entityType: 'Tenant', entityId: req.params.tenantId, metadata: json({ changed: Object.keys(parsed.data), before: current }) } });
  });
  return res.json(await termsResponse(req.params.tenantId));
}));

// Multa = parcelas restantes × mensalidade contratada × percentual, for a cancellation that takes effect on `date`.
companyRegistryRoutes.get('/:tenantId/loyalty-penalty', route(async (req, res) => {
  if (!(await tenantOr404(req.params.tenantId, res))) return;
  const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : ymd(new Date())!;
  const { terms } = await computeTerms(prisma, req.params.tenantId);
  return res.json({ date, loyalty: terms.loyalty, ...loyaltyPenalty(terms, date) });
}));

companyRegistryRoutes.get('/:tenantId/readiness', route(async (req, res) => {
  if (!(await tenantOr404(req.params.tenantId, res))) return;
  const template = await getTemplate(prisma);
  const result = await readiness(prisma, req.params.tenantId, template);
  return res.json({ ready: result.ready, problems: result.problems, templateApproved: template.approved });
}));
