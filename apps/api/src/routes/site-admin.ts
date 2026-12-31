import crypto from 'node:crypto';
import { Router } from 'express';
import { BillingPeriod, CatalogStatus, Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireMaster } from '../middleware/auth';
import { ensureSiteBootstrap, ensureInitialPlans, getSiteSettings, saveSiteSetting, publishPlan, unpublishPlan, getSiteSetting } from '../lib/site-public';
import { applyInvoicePayment, cancelSubscription, changeSubscriptionPlan, commercialMetrics, dunningConfig, runBillingEngine, BillingError } from '../lib/site-billing';
import { listProviderConfigs, saveProviderConfig, testProviderConnection, listProviderLogs, PaymentProviderError } from '../lib/site-payments';
import { confirmCheckoutPayment, reconcileCheckoutCharge, CheckoutError } from '../lib/site-checkout';
import { currentAiProvider } from '../lib/ai-provider';
import { FUNNEL_KEYS, FUNNEL_STAGES, MARKETING_CHANNELS, MARKETING_INTEGRATIONS, PAYMENT_METHODS, PAYMENT_PROVIDERS } from '../lib/site-defaults';
import { sealWith, openWith } from '../lib/secret-box';

export const siteAdminRoutes = Router();
siteAdminRoutes.use(requireAuth, requireMaster);

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const statusOf = (error: unknown) => {
  if (error instanceof CheckoutError || error instanceof BillingError || error instanceof PaymentProviderError) return { status: error.status, message: error.message, code: error.code };
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { status: 409, message: 'Registro duplicado.' };
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') return { status: 404, message: 'Registro não encontrado.' };
  if (error && typeof error === 'object' && 'status' in error && 'message' in error) return { status: Number((error as { status: number }).status), message: String((error as { message: string }).message) };
  return null;
};

const handle = (fn: (req: any, res: any) => Promise<unknown>) => async (req: any, res: any, next: any) => {
  try { await fn(req, res); } catch (error) { const mapped = statusOf(error); if (mapped) return res.status(mapped.status).json({ message: mapped.message, code: (mapped as { code?: string }).code ?? null }); return next(error); }
};

const actorId = (req: any) => (req.auth?.userId ? String(req.auth.userId) : undefined);
const pageParams = (query: Record<string, unknown>) => { const page = Math.max(1, Number(query.page) || 1); const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25)); return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize }; };

// ---------- Overview & reports ----------
siteAdminRoutes.get('/overview', handle(async (_req, res) => {
  await ensureSiteBootstrap();
  const [metrics, pages, checkoutsPending, leadsNew, proposalsOpen, configs] = await Promise.all([
    commercialMetrics(),
    prisma.sitePage.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.commercialCheckout.count({ where: { status: { in: ['PENDING_PAYMENT', 'AWAITING_PROVIDER', 'FAILED'] } } }),
    prisma.saaSLead.count({ where: { stage: { in: ['NEW', 'CONTACTED', 'DEMO_REQUESTED'] } } }),
    prisma.commercialProposal.count({ where: { status: { in: ['DRAFT', 'SENT', 'VIEWED', 'NEGOTIATION'] } } }),
    listProviderConfigs(),
  ]);
  res.json({
    metrics, pages: Object.fromEntries(pages.map(row => [row.status, row._count._all])), checkoutsPending, leadsNew, proposalsOpen,
    providers: configs.filter(item => item.enabled).map(item => ({ provider: item.provider, name: item.name, environment: item.environment, status: item.status, lastTestOk: item.lastTestOk })),
    funnelStages: FUNNEL_STAGES,
  });
}));

siteAdminRoutes.get('/reports', handle(async (req, res) => {
  const metrics = await commercialMetrics();
  const months = Math.min(12, Math.max(1, Number(req.query.months) || 6));
  const since = new Date(); since.setUTCDate(1); since.setUTCHours(0, 0, 0, 0); since.setUTCMonth(since.getUTCMonth() - (months - 1));
  const [invoices, checkouts] = await Promise.all([
    prisma.saaSInvoice.findMany({ where: { createdAt: { gte: since } }, select: { status: true, total: true, paidAt: true, createdAt: true } }),
    prisma.commercialCheckout.findMany({ where: { createdAt: { gte: since } }, select: { status: true, createdAt: true } }),
  ]);
  const series: { month: string; paid: number; open: number; checkouts: number; provisioned: number }[] = [];
  for (let index = 0; index < months; index += 1) {
    const cursor = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + index, 1));
    const key = cursor.toISOString().slice(0, 7);
    const sameMonth = (date: Date | null) => Boolean(date && date.toISOString().slice(0, 7) === key);
    series.push({
      month: key,
      paid: invoices.filter(item => item.status === 'PAID' && sameMonth(item.paidAt ?? item.createdAt)).reduce((sum, item) => sum + Number(item.total), 0),
      open: invoices.filter(item => item.status === 'OPEN' && sameMonth(item.createdAt)).reduce((sum, item) => sum + Number(item.total), 0),
      checkouts: checkouts.filter(item => sameMonth(item.createdAt)).length,
      provisioned: checkouts.filter(item => item.status === 'PROVISIONED' && sameMonth(item.createdAt)).length,
    });
  }
  res.json({ metrics, series });
}));

// ---------- Site pages & content ----------
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/;
const pagePatch = z.object({
  title: z.string().trim().min(2).max(160).optional(), eyebrow: z.string().trim().max(160).nullable().optional(), headline: z.string().trim().max(240).nullable().optional(),
  subheadline: z.string().trim().max(600).nullable().optional(), seoTitle: z.string().trim().max(180).nullable().optional(), seoDescription: z.string().trim().max(400).nullable().optional(),
  draftContent: z.record(z.string(), z.unknown()).optional(),
});

siteAdminRoutes.get('/pages', handle(async (_req, res) => {
  await ensureSiteBootstrap();
  const items = await prisma.sitePage.findMany({ orderBy: [{ kind: 'asc' }, { slug: 'asc' }] });
  res.json({ items: items.map(page => ({
    id: page.id, slug: page.slug, kind: page.kind, title: page.title, eyebrow: page.eyebrow, headline: page.headline, subheadline: page.subheadline, seoTitle: page.seoTitle, seoDescription: page.seoDescription,
    status: page.status, version: page.version, publishedVersion: page.publishedVersion, publishedAt: page.publishedAt, updatedAt: page.updatedAt,
    draftContent: page.draftContent, publishedContent: page.publishedContent,
    dirty: JSON.stringify(page.draftContent) !== JSON.stringify(page.publishedContent ?? {}) || page.title !== page.title,
  })) });
}));

siteAdminRoutes.get('/pages/:id', handle(async (req, res) => {
  const page = await prisma.sitePage.findUnique({ where: { id: req.params.id } }) ?? await prisma.sitePage.findUnique({ where: { slug: decodeURIComponent(String(req.query.slug ?? req.params.id)) } });
  if (!page) return res.status(404).json({ message: 'Página não encontrada.' });
  const dirty = JSON.stringify(page.draftContent) !== JSON.stringify(page.publishedContent ?? {});
  res.json({ page: { ...page, dirty } });
}));

siteAdminRoutes.post('/pages', handle(async (req, res) => {
  const input = z.object({ slug: z.string().trim().regex(slugPattern, 'Slug inválido (use letras minúsculas, números e hífen).'), kind: z.string().trim().max(30).default('CUSTOM'), title: z.string().trim().min(2).max(160), headline: z.string().trim().max(240).optional().nullable(), subheadline: z.string().trim().max(600).optional().nullable(), seoTitle: z.string().trim().max(180).optional().nullable(), seoDescription: z.string().trim().max(400).optional().nullable(), draftContent: z.record(z.string(), z.unknown()).default({ sections: [] }) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.' });
  const { draftContent, ...pageData } = input.data;
  const page = await prisma.sitePage.create({ data: { ...pageData, draftContent: json(draftContent), updatedById: actorId(req) ?? null } });
  res.status(201).json({ page });
}));

siteAdminRoutes.put('/pages/:id', handle(async (req, res) => {
  const input = pagePatch.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.' });
  const existing = await prisma.sitePage.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ message: 'Página não encontrada.' });
  const { draftContent, ...pagePatchData } = input.data;
  const page = await prisma.sitePage.update({ where: { id: existing.id }, data: { ...pagePatchData, ...(draftContent ? { draftContent: json(draftContent) } : {}), version: { increment: 1 }, updatedById: actorId(req) ?? null } });
  res.json({ page });
}));

siteAdminRoutes.post('/pages/:id/publish', handle(async (req, res) => {
  const existing = await prisma.sitePage.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ message: 'Página não encontrada.' });
  const now = new Date();
  const page = await prisma.sitePage.update({ where: { id: existing.id }, data: { publishedContent: existing.draftContent as Prisma.InputJsonValue, publishedVersion: existing.version, publishedAt: now, status: CatalogStatus.ACTIVE, updatedById: actorId(req) } });
  res.json({ page });
}));

siteAdminRoutes.post('/pages/:id/unpublish', handle(async (req, res) => {
  const existing = await prisma.sitePage.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ message: 'Página não encontrada.' });
  const page = await prisma.sitePage.update({ where: { id: existing.id }, data: { status: CatalogStatus.DRAFT, publishedAt: null, updatedById: actorId(req) } });
  res.json({ page });
}));

siteAdminRoutes.delete('/pages/:id', handle(async (req, res) => {
  const existing = await prisma.sitePage.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ message: 'Página não encontrada.' });
  if (existing.kind !== 'CUSTOM') return res.status(409).json({ message: 'Páginas padrão não podem ser excluídas; desative-as com Despublicar.' });
  await prisma.sitePage.delete({ where: { id: existing.id } });
  res.json({ ok: true });
}));

// ---------- Site settings ----------
siteAdminRoutes.get('/settings', handle(async (_req, res) => {
  await ensureSiteBootstrap();
  res.json({ settings: await getSiteSettings() });
}));

siteAdminRoutes.put('/settings/:key', handle(async (req, res) => {
  if (!['general', 'seo', 'analytics', 'checkout', 'marketing'].includes(req.params.key)) return res.status(404).json({ message: 'Seção de configuração desconhecida.' });
  if (req.params.key === 'checkout') {
    const input = z.object({ termsVersion: z.string().trim().min(1).max(30).optional(), retryDays: z.array(z.coerce.number().int().min(0).max(60)).max(8).optional(), graceDays: z.coerce.number().int().min(0).max(120).optional(), autoSuspend: z.boolean().optional(), defaultProvider: z.string().trim().max(40).optional() }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.' });
    return res.json({ settings: await saveSiteSetting('checkout', input.data, actorId(req)) });
  }
  const input = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: 'Valores inválidos.' });
  res.json({ settings: await saveSiteSetting(req.params.key, input.data, actorId(req)) });
}));

// ---------- Media library ----------
siteAdminRoutes.get('/media', handle(async (_req, res) => {
  const items = await prisma.siteMedia.findMany({ orderBy: { createdAt: 'desc' }, select: { id: true, filename: true, mime: true, size: true, width: true, height: true, alt: true, title: true, createdAt: true } });
  res.json({ items: items.map(item => ({ ...item, url: `/api/v1/site/media/${item.id}` })) });
}));

const mediaInput = z.object({ filename: z.string().trim().min(1).max(180), mime: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']), dataBase64: z.string().min(10), alt: z.string().trim().max(200).default(''), title: z.string().trim().max(160).optional() });
siteAdminRoutes.post('/media', handle(async (req, res) => {
  const input = mediaInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Arquivo inválido.' });
  const data = Buffer.from(input.data.dataBase64.replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (data.length === 0 || data.length > 600_000) return res.status(413).json({ message: 'Imagem deve ter até 600 KB. Otimize em WebP/JPEG antes de enviar.' });
  const media = await prisma.siteMedia.create({ data: { filename: input.data.filename, mime: input.data.mime, size: data.length, alt: input.data.alt, title: input.data.title ?? null, data, uploadedById: actorId(req) } });
  res.status(201).json({ media: { id: media.id, filename: media.filename, mime: media.mime, size: media.size, alt: media.alt, title: media.title, url: `/api/v1/site/media/${media.id}`, createdAt: media.createdAt } });
}));

siteAdminRoutes.patch('/media/:id', handle(async (req, res) => {
  const input = z.object({ alt: z.string().trim().max(200).optional(), title: z.string().trim().max(160).nullable().optional() }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: 'Dados inválidos.' });
  const media = await prisma.siteMedia.update({ where: { id: req.params.id }, data: input.data, select: { id: true, filename: true, mime: true, size: true, alt: true, title: true, createdAt: true } });
  res.json({ media });
}));

siteAdminRoutes.delete('/media/:id', handle(async (req, res) => {
  await prisma.siteMedia.delete({ where: { id: req.params.id } });
  res.json({ ok: true });
}));

// ---------- Plans publication ----------
siteAdminRoutes.get('/plans/publication', handle(async (_req, res) => {
  await ensureSiteBootstrap();
  const plans = await prisma.saaSPlan.findMany({ orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }], include: { prices: true, modules: true, publications: { orderBy: { version: 'desc' }, take: 3 } } });
  res.json({ items: plans.map(plan => {
    const latest = plan.publications[0] ?? null;
    const published = plan.publications.find(item => item.unpublishedAt === null) ?? null;
    const snapshot = published?.snapshot as { modules?: unknown[]; prices?: Record<string, number> } | undefined;
    const snapshotPrices = snapshot?.prices ?? {};
    const currentPrices = Object.fromEntries(plan.prices.map(price => [price.period, Number(price.amount)]));
    const pricesDiffer = Object.keys(currentPrices).length !== Object.keys(snapshotPrices).length || Object.entries(currentPrices).some(([period, amount]) => Number(snapshotPrices[period]) !== amount);
    const dirty = Boolean(published) && (plan.updatedAt.getTime() > (published?.publishedAt ?? new Date(0)).getTime() + 1000 || pricesDiffer);
    return { id: plan.id, key: plan.key, name: plan.name, headline: plan.headline, description: plan.description, status: plan.status, active: plan.active, publishedAt: plan.publishedAt, publishedVersion: published?.version ?? null, latestVersion: latest?.version ?? null, dirty: Boolean(published) && dirty, priceCount: plan.prices.length, moduleCount: plan.modules.length, history: plan.publications.map(item => ({ version: item.version, publishedAt: item.publishedAt, unpublishedAt: item.unpublishedAt })) };
  }) });
}));

siteAdminRoutes.post('/plans/seed-initial', handle(async (_req, res) => {
  const created = await ensureInitialPlans();
  res.json({ created });
}));

siteAdminRoutes.post('/plans/:id/publish', handle(async (req, res) => {
  const result = await publishPlan(req.params.id, actorId(req));
  res.json({ version: result.version, publishedAt: result.publication.publishedAt });
}));

siteAdminRoutes.post('/plans/:id/unpublish', handle(async (req, res) => {
  res.json(await unpublishPlan(req.params.id, actorId(req)));
}));

// ---------- Proposals ----------
const publicSiteUrl = async () => String((await getSiteSetting('seo')).canonicalUrl ?? process.env.SITE_URL ?? 'https://www.rmrestaurant.com.br').replace(/\/$/, '');

siteAdminRoutes.get('/proposals', handle(async (req, res) => {
  const { skip, take, page, pageSize } = pageParams(req.query);
  const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
  const where: Prisma.CommercialProposalWhereInput = status ? { status } : {};
  const [items, total, counts] = await Promise.all([
    prisma.commercialProposal.findMany({ where, skip, take, orderBy: { createdAt: 'desc' }, include: { lead: { select: { id: true, name: true, company: true, stage: true } }, plan: { select: { id: true, name: true, key: true } } } }),
    prisma.commercialProposal.count({ where }),
    prisma.commercialProposal.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);
  const base = await publicSiteUrl();
  res.json({ items: items.map(item => ({ ...item, link: `${base}/proposta/${item.token}` })), total, page, pageSize, counts: Object.fromEntries(counts.map(row => [row.status, row._count._all])) });
}));

siteAdminRoutes.get('/proposals/:id', handle(async (req, res) => {
  const proposal = await prisma.commercialProposal.findUnique({ where: { id: req.params.id }, include: { lead: true, plan: true } });
  if (!proposal) return res.status(404).json({ message: 'Proposta não encontrada.' });
  res.json({ proposal: { ...proposal, link: `${await publicSiteUrl()}/proposta/${proposal.token}` } });
}));

siteAdminRoutes.post('/proposals', handle(async (req, res) => {
  const input = z.object({
    leadId: z.string().uuid().optional().nullable(), planId: z.string().uuid(), billingPeriod: z.enum(['MONTHLY', 'ANNUAL']).default('MONTHLY'),
    company: z.string().trim().min(2).max(160).optional(), contactName: z.string().trim().min(2).max(120).optional(), email: z.string().trim().email().optional(), phone: z.string().trim().min(8).max(30).optional(),
    segment: z.string().trim().max(80).optional(), discount: z.coerce.number().min(0).max(1_000_000).default(0), couponCode: z.string().trim().max(40).optional(),
    notes: z.string().trim().max(2000).optional(), validUntil: z.string().datetime().optional(),
  }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.', errors: input.error.flatten() });
  const lead = input.data.leadId ? await prisma.saaSLead.findUnique({ where: { id: input.data.leadId } }) : null;
  if (input.data.leadId && !lead) return res.status(404).json({ message: 'Lead não encontrado.' });
  const plan = await prisma.saaSPlan.findUnique({ where: { id: input.data.planId }, include: { prices: true, modules: true, publications: { where: { unpublishedAt: null }, orderBy: { version: 'desc' }, take: 1 } } });
  if (!plan) return res.status(404).json({ message: 'Plano não encontrado.' });
  const period = input.data.billingPeriod === 'ANNUAL' ? BillingPeriod.ANNUAL : BillingPeriod.MONTHLY;
  const price = plan.prices.find(item => item.period === period);
  if (!price) return res.status(422).json({ message: 'O plano não possui preço para o período selecionado.' });
  const company = input.data.company ?? lead?.company; const contactName = input.data.contactName ?? lead?.name; const email = input.data.email ?? lead?.email; const phone = input.data.phone ?? lead?.phone;
  if (!company || !contactName || !email || !phone) return res.status(422).json({ message: 'Informe empresa, contato, e-mail e telefone (ou vincule um lead completo).' });
  const snapshot = plan.publications[0]?.snapshot ?? { planId: plan.id, key: plan.key, slug: plan.publicSlug ?? plan.key, name: plan.name, headline: plan.headline, description: plan.description, benefits: plan.benefits, prices: Object.fromEntries(plan.prices.map(item => [item.period, Number(item.amount)])), activationFee: Number(plan.activationFee), modules: plan.modules.map(item => ({ key: item.moduleKey, name: item.moduleKey, optional: item.optional })) };
  const monthly = Number(price.amount); const install = Number(plan.activationFee); const discount = Math.min(install + monthly, input.data.discount);
  const proposal = await prisma.commercialProposal.create({ data: {
    token: crypto.randomBytes(18).toString('hex'), status: 'DRAFT', leadId: lead?.id ?? null, company, contactName, email, phone, segment: input.data.segment ?? lead?.segment ?? null,
    planId: plan.id, planVersion: plan.publications[0]?.version ?? null, planSnapshot: json(snapshot), billingPeriod: period, installFee: install, monthlyPrice: monthly, discount,
    totalFirstPayment: Math.round((install + monthly - discount) * 100) / 100, couponCode: input.data.couponCode || null, notes: input.data.notes ?? null,
    validUntil: input.data.validUntil ? new Date(input.data.validUntil) : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), createdById: actorId(req),
  } });
  if (lead && ['NEW', 'CONTACTED', 'DEMO_REQUESTED', 'DEMO_DONE'].includes(lead.stage)) {
    await prisma.saaSLead.update({ where: { id: lead.id }, data: { stage: 'PROPOSAL_SENT', status: 'CONTACTED' } });
    await prisma.saaSLeadInteraction.create({ data: { leadId: lead.id, kind: 'PROPOSAL', description: `Proposta #${proposal.number} criada para o plano ${plan.name}.`, fromStage: lead.stage, toStage: 'PROPOSAL_SENT', actorUserId: actorId(req) } });
  }
  res.status(201).json({ proposal: { ...proposal, link: `${await publicSiteUrl()}/proposta/${proposal.token}` } });
}));

siteAdminRoutes.patch('/proposals/:id', handle(async (req, res) => {
  const input = z.object({ status: z.enum(['DRAFT', 'SENT', 'VIEWED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CONVERTED', 'CANCELLED']).optional(), notes: z.string().trim().max(2000).nullable().optional(), discount: z.coerce.number().min(0).optional(), validUntil: z.string().datetime().nullable().optional() }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: 'Dados inválidos.' });
  const existing = await prisma.commercialProposal.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ message: 'Proposta não encontrada.' });
  const discount = input.data.discount ?? Number(existing.discount);
  const total = Math.max(0, Number(existing.installFee) + Number(existing.monthlyPrice) - discount);
  const proposal = await prisma.commercialProposal.update({ where: { id: existing.id }, data: { ...input.data, ...(input.data.discount !== undefined ? { discount, totalFirstPayment: total } : {}), ...(input.data.validUntil !== undefined ? { validUntil: input.data.validUntil ? new Date(input.data.validUntil) : null } : {}), ...(input.data.status === 'SENT' && !existing.sentAt ? { sentAt: new Date() } : {}) } });
  res.json({ proposal: { ...proposal, link: `${await publicSiteUrl()}/proposta/${proposal.token}` } });
}));

siteAdminRoutes.post('/proposals/:id/send', handle(async (req, res) => {
  const existing = await prisma.commercialProposal.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ message: 'Proposta não encontrada.' });
  const proposal = await prisma.commercialProposal.update({ where: { id: existing.id }, data: { status: 'SENT', sentAt: new Date() } });
  res.json({ proposal: { ...proposal, link: `${await publicSiteUrl()}/proposta/${proposal.token}` } });
}));

siteAdminRoutes.delete('/proposals/:id', handle(async (req, res) => {
  const existing = await prisma.commercialProposal.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ message: 'Proposta não encontrada.' });
  if (!['DRAFT', 'CANCELLED', 'EXPIRED', 'REJECTED'].includes(existing.status)) return res.status(409).json({ message: 'Somente propostas em rascunho ou encerradas podem ser excluídas.' });
  await prisma.commercialProposal.delete({ where: { id: existing.id } });
  res.json({ ok: true });
}));

// ---------- CRM: leads & funnel ----------
const stageKeys = FUNNEL_KEYS as readonly string[];
siteAdminRoutes.get('/leads', handle(async (req, res) => {
  const { skip, take, page, pageSize } = pageParams(req.query);
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const stage = typeof req.query.stage === 'string' && req.query.stage ? req.query.stage : undefined;
  const source = typeof req.query.source === 'string' && req.query.source ? req.query.source : undefined;
  const where: Prisma.SaaSLeadWhereInput = { ...(stage ? { stage } : {}), ...(source ? { source } : {}), ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { company: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }] } : {}) };
  const [items, total, stageCounts, sources] = await Promise.all([
    prisma.saaSLead.findMany({ where, skip, take, orderBy: { updatedAt: 'desc' }, include: { _count: { select: { interactions: true, proposals: true } } } }),
    prisma.saaSLead.count({ where }),
    prisma.saaSLead.groupBy({ by: ['stage'], _count: { _all: true } }),
    prisma.saaSLead.groupBy({ by: ['source'], _count: { _all: true } }),
  ]);
  res.json({ items, total, page, pageSize, stages: FUNNEL_STAGES.map(item => ({ ...item, count: stageCounts.find(row => row.stage === item.key)?._count._all ?? 0 })), sources: sources.map(row => ({ source: row.source ?? 'desconhecida', count: row._count._all })) });
}));

siteAdminRoutes.post('/leads', handle(async (req, res) => {
  const input = z.object({ name: z.string().trim().min(2).max(120), company: z.string().trim().max(160).default(''), email: z.string().trim().toLowerCase().email().max(160), phone: z.string().trim().min(8).max(30), city: z.string().trim().max(80).optional(), segment: z.string().trim().max(80).optional(), planInterest: z.string().trim().max(80).optional(), source: z.string().trim().max(60).optional(), stage: z.enum(stageKeys as [string, ...string[]]).optional(), notes: z.string().trim().max(2000).optional(), message: z.string().trim().max(2000).optional() }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.' });
  const stageInfo = FUNNEL_STAGES.find(item => item.key === (input.data.stage ?? 'NEW')) ?? FUNNEL_STAGES[0];
  const lead = await prisma.saaSLead.create({ data: { ...input.data, company: input.data.company || input.data.name, stage: stageInfo.key, status: stageInfo.status as never, kind: 'CRM' } });
  await prisma.saaSLeadInteraction.create({ data: { leadId: lead.id, kind: 'CREATED', description: 'Lead cadastrado pelo administrador.', toStage: stageInfo.key, actorUserId: actorId(req) } });
  res.status(201).json({ lead });
}));

siteAdminRoutes.get('/leads/:id', handle(async (req, res) => {
  const lead = await prisma.saaSLead.findUnique({ where: { id: req.params.id }, include: { interactions: { orderBy: { createdAt: 'desc' } }, proposals: { orderBy: { createdAt: 'desc' } } } });
  if (!lead) return res.status(404).json({ message: 'Lead não encontrado.' });
  res.json({ lead });
}));

siteAdminRoutes.patch('/leads/:id', handle(async (req, res) => {
  const input = z.object({ stage: z.enum(stageKeys as [string, ...string[]]).optional(), notes: z.string().trim().max(2000).nullable().optional(), segment: z.string().trim().max(80).nullable().optional(), planInterest: z.string().trim().max(80).nullable().optional(), source: z.string().trim().max(60).nullable().optional(), lostReason: z.string().trim().max(500).nullable().optional(), name: z.string().trim().min(2).max(120).optional(), company: z.string().trim().max(160).optional(), email: z.string().trim().toLowerCase().email().max(160).optional(), phone: z.string().trim().min(8).max(30).optional(), city: z.string().trim().max(80).nullable().optional() }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.' });
  const existing = await prisma.saaSLead.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ message: 'Lead não encontrado.' });
  const stageInfo = input.data.stage ? FUNNEL_STAGES.find(item => item.key === input.data.stage) : null;
  const lead = await prisma.$transaction(async tx => {
    const updated = await tx.saaSLead.update({ where: { id: existing.id }, data: { ...input.data, ...(stageInfo ? { stage: stageInfo.key, status: stageInfo.status as never, ...(stageInfo.key === 'WON' && !existing.convertedAt ? { convertedAt: new Date() } : {}) } : {}) } });
    if (stageInfo && stageInfo.key !== existing.stage) await tx.saaSLeadInteraction.create({ data: { leadId: existing.id, kind: 'STAGE_CHANGE', description: `Etapa alterada: ${existing.stage} → ${stageInfo.key}.`, fromStage: existing.stage, toStage: stageInfo.key, actorUserId: actorId(req) } });
    return updated;
  });
  res.json({ lead });
}));

siteAdminRoutes.post('/leads/:id/interactions', handle(async (req, res) => {
  const input = z.object({ kind: z.enum(['NOTE', 'CALL', 'EMAIL', 'WHATSAPP', 'MEETING', 'DEMO', 'OTHER']).default('NOTE'), description: z.string().trim().min(2).max(2000) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.' });
  const lead = await prisma.saaSLead.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!lead) return res.status(404).json({ message: 'Lead não encontrado.' });
  const interaction = await prisma.saaSLeadInteraction.create({ data: { leadId: lead.id, kind: input.data.kind, description: input.data.description, actorUserId: actorId(req) } });
  await prisma.saaSLead.update({ where: { id: lead.id }, data: { updatedAt: new Date() } });
  res.status(201).json({ interaction });
}));

siteAdminRoutes.delete('/leads/:id', handle(async (req, res) => {
  await prisma.saaSLead.delete({ where: { id: req.params.id } });
  res.json({ ok: true });
}));

// ---------- Payment providers, charges, checkouts, webhooks ----------
siteAdminRoutes.get('/payment-providers', handle(async (_req, res) => {
  const configs = await listProviderConfigs();
  res.json({ providers: configs, catalog: PAYMENT_PROVIDERS, methods: PAYMENT_METHODS });
}));

siteAdminRoutes.put('/payment-providers/:provider/:environment', handle(async (req, res) => {
  const provider = req.params.provider.toUpperCase(); const environment = req.params.environment.toUpperCase();
  if (!['SANDBOX', 'PRODUCTION'].includes(environment)) return res.status(400).json({ message: 'Ambiente inválido.' });
  const input = z.object({ enabled: z.boolean().optional(), methods: z.array(z.enum(['PIX', 'BOLETO', 'CREDIT_CARD'])).optional(), publicKey: z.string().trim().max(200).nullable().optional(), credentials: z.record(z.string(), z.union([z.string().max(200000), z.null()])).optional(), webhookToken: z.string().trim().max(300).nullable().optional() }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.' });
  const saved = await saveProviderConfig({ provider, environment, ...input.data });
  res.json({ provider: saved });
}));

siteAdminRoutes.post('/payment-providers/:provider/:environment/test', handle(async (req, res) => {
  const result = await testProviderConnection(req.params.provider.toUpperCase(), req.params.environment.toUpperCase());
  res.json(result);
}));

siteAdminRoutes.get('/payment-logs', handle(async (req, res) => {
  const provider = typeof req.query.provider === 'string' && req.query.provider ? req.query.provider.toUpperCase() : undefined;
  res.json({ items: await listProviderLogs(provider, Number(req.query.limit) || 80) });
}));

siteAdminRoutes.get('/checkouts', handle(async (req, res) => {
  const { skip, take, page, pageSize } = pageParams(req.query);
  const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const where: Prisma.CommercialCheckoutWhereInput = { ...(status ? { status } : {}), ...(q ? { OR: [{ protocol: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }, { document: { contains: q } }, { adminEmail: { contains: q, mode: 'insensitive' } }] } : {}) };
  const [items, total, counts] = await Promise.all([
    prisma.commercialCheckout.findMany({ where, skip, take, orderBy: { createdAt: 'desc' }, select: { id: true, protocol: true, status: true, planId: true, planSnapshot: true, company: true, segment: true, contactName: true, email: true, phone: true, document: true, adminName: true, adminEmail: true, billingPeriod: true, installFee: true, monthlyPrice: true, discount: true, totalDue: true, couponCode: true, paymentMethod: true, provider: true, providerChargeId: true, acceptedTerms: true, acceptedTermsAt: true, termsVersion: true, contractId: true, invoiceId: true, tenantId: true, proposalId: true, lastError: true, paidAt: true, provisionedAt: true, createdAt: true, updatedAt: true, charges: { orderBy: { createdAt: 'desc' } }, tenant: { select: { id: true, name: true, slug: true, status: true } }, _count: { select: { charges: true } } } }),
    prisma.commercialCheckout.count({ where }),
    prisma.commercialCheckout.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);
  res.json({ items, total, page, pageSize, counts: Object.fromEntries(counts.map(row => [row.status, row._count._all])) });
}));

siteAdminRoutes.get('/checkouts/:id', handle(async (req, res) => {
  const found = await prisma.commercialCheckout.findUnique({ where: { id: req.params.id }, include: { charges: { orderBy: { createdAt: 'desc' } }, tenant: true } });
  if (!found) return res.status(404).json({ message: 'Contratação não encontrada.' });
  const { adminPasswordHash: _hash, accessToken: _token, ...checkout } = found;
  void _hash; void _token;
  if (!checkout) return res.status(404).json({ message: 'Contratação não encontrada.' });
  res.json({ checkout });
}));

siteAdminRoutes.post('/checkouts/:id/reconcile', handle(async (req, res) => {
  res.json(await reconcileCheckoutCharge(req.params.id));
}));

siteAdminRoutes.post('/checkouts/:id/retry-provision', handle(async (req, res) => {
  const checkout = await prisma.commercialCheckout.findUnique({ where: { id: req.params.id }, include: { charges: { where: { status: 'PAID' }, orderBy: { createdAt: 'desc' } } } });
  if (!checkout) return res.status(404).json({ message: 'Contratação não encontrada.' });
  if (checkout.status === 'PROVISIONED') return res.json({ checkout, alreadyProcessed: true });
  const charge = checkout.charges[0];
  if (!charge) return res.status(409).json({ message: 'Não há pagamento confirmado pelo provedor para provisionar.' });
  res.json(await confirmCheckoutPayment(checkout.id, { provider: charge.provider, chargeExternalId: charge.externalId, paidAt: charge.paidAt ?? new Date() }));
}));

siteAdminRoutes.get('/webhooks', handle(async (req, res) => {
  const { skip, take, page, pageSize } = pageParams(req.query);
  const [items, total] = await Promise.all([prisma.gatewayWebhookEvent.findMany({ skip, take, orderBy: { createdAt: 'desc' } }), prisma.gatewayWebhookEvent.count()]);
  res.json({ items, total, page, pageSize });
}));

// ---------- Billing engine ----------
siteAdminRoutes.get('/billing/config', handle(async (_req, res) => { res.json({ config: await dunningConfig(), raw: await getSiteSetting('checkout') }); }));
siteAdminRoutes.post('/billing/run', handle(async (_req, res) => { res.json({ result: await runBillingEngine() }); }));

siteAdminRoutes.get('/billing/invoices', handle(async (req, res) => {
  const { skip, take, page, pageSize } = pageParams(req.query);
  const status = typeof req.query.status === 'string' && req.query.status ? (req.query.status as Prisma.EnumSaaSInvoiceStatusFilter['equals']) : undefined;
  const [items, total] = await Promise.all([
    prisma.saaSInvoice.findMany({ where: status ? { status } : undefined, skip, take, orderBy: { createdAt: 'desc' }, include: { tenant: { select: { id: true, name: true, slug: true, status: true } }, plan: { select: { id: true, name: true } } } }),
    prisma.saaSInvoice.count({ where: status ? { status } : undefined }),
  ]);
  res.json({ items, total, page, pageSize });
}));

siteAdminRoutes.post('/billing/invoices/:id/pay', handle(async (req, res) => {
  const input = z.object({ method: z.string().trim().min(2).max(40).default('MANUAL'), reference: z.string().trim().max(160).optional(), paidAt: z.string().datetime().optional() }).safeParse(req.body ?? {});
  if (!input.success) return res.status(400).json({ message: 'Dados inválidos.' });
  res.json(await applyInvoicePayment(req.params.id, { ...input.data, paidAt: input.data.paidAt ? new Date(input.data.paidAt) : undefined, actorUserId: actorId(req), source: 'ADMIN_RECONCILIATION' }));
}));

siteAdminRoutes.post('/billing/tenants/:tenantId/change-plan', handle(async (req, res) => {
  const input = z.object({ planId: z.string().uuid(), billingPeriod: z.enum(['MONTHLY', 'ANNUAL']).optional(), notes: z.string().trim().max(400).optional() }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.' });
  res.json({ result: await changeSubscriptionPlan(req.params.tenantId, { planId: input.data.planId, billingPeriod: input.data.billingPeriod as BillingPeriod | undefined, notes: input.data.notes, actorUserId: actorId(req) }) });
}));

siteAdminRoutes.post('/billing/tenants/:tenantId/cancel', handle(async (req, res) => {
  const input = z.object({ reason: z.string().trim().min(3).max(400) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: 'Informe o motivo do cancelamento.' });
  res.json({ license: await cancelSubscription(req.params.tenantId, input.data.reason, actorId(req)) });
}));

// ---------- Commercial marketing (SaaS) ----------
siteAdminRoutes.get('/marketing/overview', handle(async (_req, res) => {
  const [campaigns, contents, settings] = await Promise.all([prisma.siteMarketingCampaign.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }), prisma.siteMarketingContent.findMany({ orderBy: { updatedAt: 'desc' }, take: 100 }), getSiteSetting('marketing')]);
  const budget = campaigns.reduce((sum, item) => sum + Number(item.budgetMonthly ?? 0), 0); const spent = campaigns.reduce((sum, item) => sum + Number(item.spent ?? 0), 0);
  res.json({ campaigns, contents, budget: { monthlyPlanned: budget, spent, cap: Number(settings.monthlyBudgetCap ?? 0) }, channels: MARKETING_CHANNELS });
}));

siteAdminRoutes.get('/marketing/campaigns', handle(async (_req, res) => { res.json({ items: await prisma.siteMarketingCampaign.findMany({ orderBy: { createdAt: 'desc' }, include: { _count: { select: { contents: true } } } }) }); }));
const campaignInput = z.object({ name: z.string().trim().min(2).max(160), channel: z.string().trim().min(2).max(40), objective: z.string().trim().max(600).nullable().optional(), status: z.enum(['PLANNED', 'ACTIVE', 'PAUSED', 'FINISHED', 'CANCELLED']).default('PLANNED'), budgetMonthly: z.coerce.number().min(0).max(10_000_000).nullable().optional(), spent: z.coerce.number().min(0).max(100_000_000).optional(), startsAt: z.string().datetime().nullable().optional(), endsAt: z.string().datetime().nullable().optional(), segment: z.string().trim().max(80).nullable().optional(), utmSource: z.string().trim().max(80).nullable().optional(), utmMedium: z.string().trim().max(80).nullable().optional(), utmCampaign: z.string().trim().max(120).nullable().optional(), notes: z.string().trim().max(2000).nullable().optional() });
const dates = <T extends { startsAt?: string | null; endsAt?: string | null }>(value: T) => ({ ...value, ...(value.startsAt !== undefined ? { startsAt: value.startsAt ? new Date(value.startsAt) : null } : {}), ...(value.endsAt !== undefined ? { endsAt: value.endsAt ? new Date(value.endsAt) : null } : {}) });

siteAdminRoutes.post('/marketing/campaigns', handle(async (req, res) => {
  const input = campaignInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.' });
  const campaign = await prisma.siteMarketingCampaign.create({ data: { ...dates(input.data), createdById: actorId(req) ?? null } });
  res.status(201).json({ campaign });
}));

siteAdminRoutes.patch('/marketing/campaigns/:id', handle(async (req, res) => {
  const input = campaignInput.partial().safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.' });
  const campaign = await prisma.siteMarketingCampaign.update({ where: { id: req.params.id }, data: dates(input.data) });
  res.json({ campaign });
}));

siteAdminRoutes.delete('/marketing/campaigns/:id', handle(async (req, res) => { await prisma.siteMarketingCampaign.delete({ where: { id: req.params.id } }); res.json({ ok: true }); }));

siteAdminRoutes.get('/marketing/contents', handle(async (_req, res) => { res.json({ items: await prisma.siteMarketingContent.findMany({ orderBy: { updatedAt: 'desc' }, include: { campaign: { select: { id: true, name: true } } } }) }); }));
const contentInput = z.object({ title: z.string().trim().min(2).max(180), kind: z.enum(['POST', 'ARTICLE', 'AD_COPY', 'LANDING', 'EMAIL', 'WHATSAPP', 'SCRIPT']).default('POST'), channel: z.string().trim().min(2).max(40), body: z.string().trim().min(1).max(20000), status: z.enum(['IDEA', 'DRAFT', 'REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHED']).default('IDEA'), scheduledAt: z.string().datetime().nullable().optional(), campaignId: z.string().uuid().nullable().optional(), segment: z.string().trim().max(80).nullable().optional(), keywords: z.array(z.string().trim().max(60)).max(20).default([]) });

siteAdminRoutes.post('/marketing/contents', handle(async (req, res) => {
  const input = contentInput.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.' });
  const content = await prisma.siteMarketingContent.create({ data: { ...input.data, scheduledAt: input.data.scheduledAt ? new Date(input.data.scheduledAt) : null, createdById: actorId(req) ?? null } });
  res.status(201).json({ content });
}));

siteAdminRoutes.patch('/marketing/contents/:id', handle(async (req, res) => {
  const input = contentInput.partial().safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.' });
  const existing = await prisma.siteMarketingContent.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!existing) return res.status(404).json({ message: 'Conteúdo não encontrado.' });
  const content = await prisma.siteMarketingContent.update({ where: { id: existing.id }, data: { ...input.data, ...(input.data.scheduledAt !== undefined ? { scheduledAt: input.data.scheduledAt ? new Date(input.data.scheduledAt) : null } : {}), ...(input.data.status === 'PUBLISHED' ? { publishedAt: new Date() } : {}) } });
  res.json({ content });
}));

siteAdminRoutes.delete('/marketing/contents/:id', handle(async (req, res) => { await prisma.siteMarketingContent.delete({ where: { id: req.params.id } }); res.json({ ok: true }); }));

siteAdminRoutes.post('/marketing/contents/generate', handle(async (req, res) => {
  const input = z.object({ kind: z.enum(['POST', 'ARTICLE', 'AD_COPY', 'LANDING', 'EMAIL', 'WHATSAPP', 'SCRIPT']).default('POST'), channel: z.string().trim().max(40).default('INSTAGRAM'), topic: z.string().trim().min(3).max(300), segment: z.string().trim().max(80).optional(), plan: z.string().trim().max(80).optional(), campaignId: z.string().uuid().optional() }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: input.error.issues[0]?.message ?? 'Dados inválidos.' });
  const provider = currentAiProvider();
  if (!provider) return res.status(503).json({ message: 'Nenhum provedor de IA configurado no servidor. Configure em Serviços da Plataforma para gerar textos automáticos.', code: 'AI_NOT_CONFIGURED' });
  const system = 'Você é o redator de marketing do RM Restaurant, sistema de gestão para restaurantes. Escreva em português do Brasil, tom premium e direto, sem promessas falsas, sem inventar preços. Foque em benefícios reais: PDV, delivery, cozinha, estoque, financeiro, Vendedor IA no WhatsApp, relatórios.';
  const question = `Crie um conteúdo do tipo ${input.data.kind} para o canal ${input.data.channel} sobre: ${input.data.topic}.${input.data.segment ? ` Público: ${input.data.segment}.` : ''}${input.data.plan ? ` Plano relacionado: ${input.data.plan}.` : ''} Inclua título na primeira linha, corpo pronto para publicar e 3 chamadas para ação.`;
  let text: string | null = null;
  try { const detailed = provider.answerDetailed ? await provider.answerDetailed({ system, question, maxTokens: 900 }) : null; text = detailed?.text ?? await provider.answer({ system, question }); }
  catch (error) { return res.status(502).json({ message: `Falha ao consultar o provedor de IA: ${error instanceof Error ? error.message : 'erro desconhecido'}` }); }
  if (!text) return res.status(502).json({ message: 'O provedor de IA não retornou conteúdo.' });
  const lines = text.trim().split('\n'); const title = (lines[0] ?? input.data.topic).replace(/^#+\s*/, '').slice(0, 170); const body = lines.slice(1).join('\n').trim() || text.trim();
  const content = await prisma.siteMarketingContent.create({ data: { title, kind: input.data.kind, channel: input.data.channel, body, status: 'DRAFT', campaignId: input.data.campaignId ?? null, segment: input.data.segment ?? null, aiGenerated: true, createdById: actorId(req) ?? null } });
  res.status(201).json({ content });
}));

// Marketing integrations (credentials sealed; checks are real HTTP where the provider allows).
const integrationEnv = ['MARKETING_ENCRYPTION_KEY', 'INTEGRATION_ENCRYPTION_KEY', 'MFA_ENCRYPTION_KEY'];
const integrationPurpose = (provider: string) => `site-marketing-integration:${provider}`;
const openIntegration = (provider: string, credentials: unknown) => { const stored = credentials as { sealed?: string } | null; if (!stored?.sealed) return {}; try { return JSON.parse(openWith(integrationPurpose(provider), integrationEnv, stored.sealed)) as Record<string, string>; } catch { return {}; } };

siteAdminRoutes.get('/marketing/integrations', handle(async (_req, res) => {
  const rows = await prisma.marketingIntegration.findMany();
  const items = MARKETING_INTEGRATIONS.map(def => {
    const row = rows.find(item => item.provider === def.provider);
    const creds = row ? openIntegration(def.provider, row.credentials) : {};
    return { provider: def.provider, label: def.label, fields: def.fields.map(field => ({ key: field.key, label: field.label, secret: Boolean(field.secret), configured: Boolean(creds[field.key]) })), status: row?.status ?? 'PENDING_CREDENTIALS', accountId: row?.accountId ?? null, config: row?.config ?? {}, lastCheckAt: row?.lastCheckAt ?? null, lastCheckMessage: row?.lastCheckMessage ?? null };
  });
  res.json({ items });
}));

siteAdminRoutes.put('/marketing/integrations/:provider', handle(async (req, res) => {
  const def = MARKETING_INTEGRATIONS.find(item => item.provider === req.params.provider.toUpperCase());
  if (!def) return res.status(404).json({ message: 'Integração desconhecida.' });
  const input = z.object({ credentials: z.record(z.string(), z.union([z.string().max(20000), z.null()])).default({}), accountId: z.string().trim().max(160).nullable().optional(), config: z.record(z.string(), z.unknown()).optional() }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: 'Dados inválidos.' });
  const existing = await prisma.marketingIntegration.findUnique({ where: { provider: def.provider } });
  const current = existing ? openIntegration(def.provider, existing.credentials) : {};
  const next: Record<string, string> = { ...current };
  for (const field of def.fields) { const value = input.data.credentials[field.key]; if (typeof value === 'string' && value.trim()) next[field.key] = value.trim(); else if (value === null) delete next[field.key]; }
  const complete = def.fields.some(field => next[field.key]);
  const sealed = Object.keys(next).length ? { sealed: sealWith(integrationPurpose(def.provider), integrationEnv, JSON.stringify(next)) } : Prisma.JsonNull;
  const row = await prisma.marketingIntegration.upsert({ where: { provider: def.provider }, create: { provider: def.provider, status: complete ? 'CONFIGURED' : 'PENDING_CREDENTIALS', accountId: input.data.accountId ?? null, config: json(input.data.config ?? {}), credentials: sealed }, update: { status: complete ? 'CONFIGURED' : 'PENDING_CREDENTIALS', ...(input.data.accountId !== undefined ? { accountId: input.data.accountId } : {}), ...(input.data.config ? { config: json(input.data.config) } : {}), credentials: sealed } });
  res.json({ integration: { provider: row.provider, status: row.status, accountId: row.accountId, updatedAt: row.updatedAt } });
}));

siteAdminRoutes.post('/marketing/integrations/:provider/check', handle(async (req, res) => {
  const provider = req.params.provider.toUpperCase();
  const row = await prisma.marketingIntegration.findUnique({ where: { provider } });
  if (!row) return res.status(404).json({ message: 'Integração não cadastrada.' });
  const creds = openIntegration(provider, row.credentials);
  let ok = false; let message = 'Credenciais incompletas.';
  try {
    if (['META_ADS', 'FACEBOOK', 'INSTAGRAM'].includes(provider)) {
      if (!creds.accessToken) throw new Error('Access Token não informado.');
      const response = await fetch(`https://graph.facebook.com/v20.0/me?fields=id,name&access_token=${encodeURIComponent(creds.accessToken)}`, { signal: AbortSignal.timeout(10_000) });
      const body = await response.json() as { id?: string; name?: string; error?: { message?: string } };
      if (!response.ok || body.error) throw new Error(body.error?.message ?? `Meta respondeu HTTP ${response.status}.`);
      ok = true; message = `Conta Meta validada: ${body.name ?? body.id}.`;
    } else if (provider === 'GOOGLE_ANALYTICS') {
      if (!creds.measurementId || !/^G-[A-Z0-9]+$/i.test(creds.measurementId)) throw new Error('Measurement ID inválido (formato G-XXXX).');
      ok = Boolean(creds.apiSecret); message = ok ? 'Credenciais GA4 salvas. A validação ativa ocorre quando o site enviar eventos ao Measurement Protocol.' : 'Informe o API Secret do Measurement Protocol.';
    } else if (provider === 'GOOGLE_SEARCH_CONSOLE') {
      if (!creds.siteUrl || !creds.verificationToken) throw new Error('Informe a URL da propriedade e o token de verificação.');
      const response = await fetch(creds.siteUrl, { signal: AbortSignal.timeout(10_000) });
      const html = await response.text();
      ok = html.includes(creds.verificationToken); message = ok ? 'Meta tag de verificação encontrada no site.' : 'Token de verificação não encontrado no HTML do site.';
    } else if (provider === 'GOOGLE_ADS') {
      if (!creds.developerToken || !creds.clientId || !creds.refreshToken || !creds.customerId) throw new Error('Preencha developer token, client ID, refresh token e ID da conta.');
      const tokenResponse = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: creds.clientId, client_secret: creds.clientSecret ?? '', refresh_token: creds.refreshToken, grant_type: 'refresh_token' }), signal: AbortSignal.timeout(10_000) });
      const token = await tokenResponse.json() as { access_token?: string; error_description?: string };
      if (!tokenResponse.ok || !token.access_token) throw new Error(token.error_description ?? `Google OAuth respondeu HTTP ${tokenResponse.status}.`);
      ok = true; message = 'Token de acesso obtido. Configure a conta de anúncios para acompanhar campanhas.';
    } else throw new Error('Integração sem verificação automática.');
  } catch (error) { message = error instanceof Error ? error.message : 'Falha na verificação.'; }
  const updated = await prisma.marketingIntegration.update({ where: { provider }, data: { lastCheckAt: new Date(), lastCheckMessage: message.slice(0, 500), status: ok ? 'CONNECTED' : 'ERROR' } });
  res.json({ ok, message, integration: { provider: updated.provider, status: updated.status, lastCheckAt: updated.lastCheckAt, lastCheckMessage: updated.lastCheckMessage } });
}));
