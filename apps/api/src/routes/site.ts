import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { ensureSiteBootstrap, getSiteSettings, listPublishedPlans, publicPage, publicPageList, publicPlanBySlug, recordLead } from '../lib/site-public';
import { publicPaymentOptions, publicCheckoutView, createCheckout, publicCheckout, startCheckoutPayment, processPaymentWebhook, proposalByToken, CheckoutError } from '../lib/site-checkout';
import { PAYMENT_METHODS, SEGMENTS } from '../lib/site-defaults';

export const siteRoutes = Router();

const limiter = (limit: number, windowMinutes: number, message: string) => rateLimit({ windowMs: windowMinutes * 60 * 1000, limit, standardHeaders: 'draft-7', legacyHeaders: false, message: { message } });
siteRoutes.use(limiter(1200, 15, 'Muitas requisições. Aguarde alguns minutos.'));
siteRoutes.post('/leads', limiter(20, 60, 'Muitas solicitações. Tente novamente mais tarde.'));
siteRoutes.post('/checkout', limiter(20, 60, 'Muitas tentativas de contratação. Tente novamente mais tarde.'));
siteRoutes.post('/webhooks/:provider', limiter(1200, 15, 'Limite de webhooks excedido.'));

const fail = (res: any, error: unknown) => {
  if (error instanceof CheckoutError) return res.status(error.status).json({ message: error.message, code: error.code, details: error.details ?? null });
  throw error;
};

siteRoutes.get('/bootstrap', async (_req, res, next) => {
  try {
    await ensureSiteBootstrap();
    const [settings, pages, plans] = await Promise.all([getSiteSettings(), publicPageList(), listPublishedPlans()]);
    const checkout = settings.checkout ?? {};
    return res.json({
      settings: { general: settings.general ?? {}, seo: settings.seo ?? {}, analytics: settings.analytics ?? {} },
      termsVersion: checkout.termsVersion ?? '2026.12', segments: SEGMENTS, pages,
      plans: plans.map(plan => ({ ...plan })),
    });
  } catch (error) { return next(error); }
});

siteRoutes.get('/pages', async (req, res, next) => {
  try {
    const slug = String(req.query.slug ?? '').trim();
    if (!slug) return res.json({ items: await publicPageList() });
    const page = await publicPage(slug);
    if (!page) return res.status(404).json({ message: 'Página não encontrada.' });
    return res.json({ page });
  } catch (error) { return next(error); }
});

siteRoutes.get('/plans', async (_req, res, next) => {
  try { await ensureSiteBootstrap(); return res.json({ items: await listPublishedPlans() }); } catch (error) { return next(error); }
});

siteRoutes.get('/plans/:slug', async (req, res, next) => {
  try { await ensureSiteBootstrap(); const plan = await publicPlanBySlug(req.params.slug); if (!plan) return res.status(404).json({ message: 'Plano não encontrado.' }); return res.json({ plan }); } catch (error) { return next(error); }
});

siteRoutes.get('/payment-options', async (_req, res, next) => {
  try { return res.json({ ...(await publicPaymentOptions()), methodsCatalog: PAYMENT_METHODS }); } catch (error) { return next(error); }
});

siteRoutes.get('/media/:id', async (req, res, next) => {
  try {
    const media = await prisma.siteMedia.findUnique({ where: { id: req.params.id } });
    if (!media) return res.status(404).json({ message: 'Arquivo não encontrado.' });
    res.setHeader('Content-Type', media.mime); res.setHeader('Cache-Control', 'public, max-age=86400, immutable'); res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(Buffer.from(media.data));
  } catch (error) { return next(error); }
});

const leadSchema = z.object({
  name: z.string().trim().min(2, 'Informe seu nome.').max(120), company: z.string().trim().max(160).optional().default(''),
  email: z.string().trim().toLowerCase().email('E-mail inválido.').max(160), phone: z.string().trim().min(10, 'Informe um telefone/WhatsApp válido.').max(30),
  city: z.string().trim().max(80).optional().default(''), interest: z.string().trim().max(120).optional().default(''), message: z.string().trim().max(2000).optional().default(''),
  kind: z.enum(['DEMO', 'CONTACT', 'SITE', 'CHECKOUT']).optional().default('CONTACT'), segment: z.string().trim().max(80).optional(), planInterest: z.string().trim().max(80).optional(),
  source: z.string().trim().max(60).optional(), medium: z.string().trim().max(60).optional(), campaign: z.string().trim().max(120).optional(), landingPath: z.string().trim().max(200).optional(),
});
siteRoutes.post('/leads', async (req, res, next) => {
  try {
    const parsed = leadSchema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ message: parsed.error.issues[0]?.message ?? 'Confira os campos.', errors: parsed.error.flatten() });
    const { lead, duplicate } = await recordLead(parsed.data);
    return res.status(duplicate ? 200 : 201).json({ ok: true, protocol: `LEAD-${lead.id.slice(0, 8).toUpperCase()}`, duplicate });
  } catch (error) { return next(error); }
});

siteRoutes.post('/checkout', async (req, res, next) => {
  try {
    const key = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'].slice(0, 120) : undefined;
    const result = await createCheckout(req.body, { idempotencyKey: key, ip: req.ip });
    return res.status(result.duplicate ? 200 : 201).json({ protocol: result.checkout.protocol, token: result.token, checkout: publicCheckoutView(await prisma.commercialCheckout.findUniqueOrThrow({ where: { id: result.checkout.id }, include: { charges: { orderBy: { createdAt: 'desc' } } } })) });
  } catch (error) { try { return fail(res, error); } catch (unexpected) { return next(unexpected); } }
});

siteRoutes.get('/checkout/:protocol', async (req, res, next) => {
  try {
    const token = String(req.query.token ?? req.headers['x-checkout-token'] ?? '');
    return res.json({ checkout: await publicCheckout(req.params.protocol, token) });
  } catch (error) { try { return fail(res, error); } catch (unexpected) { return next(unexpected); } }
});

siteRoutes.post('/checkout/:protocol/pay', async (req, res, next) => {
  try {
    const token = String(req.query.token ?? req.headers['x-checkout-token'] ?? req.body?.token ?? '');
    const checkout = await startCheckoutPayment(req.params.protocol, token, req.body ?? {});
    return res.json({ checkout });
  } catch (error) { try { return fail(res, error); } catch (unexpected) { return next(unexpected); } }
});

siteRoutes.post('/webhooks/:provider', async (req, res, next) => {
  try {
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    const result = await processPaymentWebhook(req.params.provider, req.headers, raw);
    return res.json({ ok: true, ...result });
  } catch (error) { try { return fail(res, error); } catch (unexpected) { return next(unexpected); } }
});

siteRoutes.get('/proposals/:token', async (req, res, next) => {
  try { return res.json({ proposal: await proposalByToken(req.params.token) }); } catch (error) { try { return fail(res, error); } catch (unexpected) { return next(unexpected); } }
});
