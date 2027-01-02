import './lib/env';
import { assertProductionEnv } from './lib/env-check';
import { ensureModuleCatalogOnce, ensureCommandCenterGrants } from './lib/module-catalog';
import { ensurePermissionRegistry } from './lib/access/registry';
import { startAiConfigRefresh } from './lib/ai-provider';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { requireAuth, sessionRateKey } from './middleware/auth';
import { timingSafeEqual } from 'node:crypto';
import { UserRole } from '@prisma/client';
import { authRoutes } from './routes/auth';
import { prisma } from './lib/prisma';
import { WhatsappSessionManager, runsInApi, setActiveWhatsappManager } from './lib/whatsapp-sessions';
import { readWorkerHealth } from './lib/worker-health';
import { installProcessGuard, processGuardCounts } from './lib/process-guard';
import { readiness } from './lib/readiness';
import { databaseConfigFailure } from './lib/db-config-error';
import { scaleRoutes } from './routes/scale';
import { deliverLiveEvent } from './lib/live-events';
import { migrationRoutes } from './routes/migrations';
import { promotionRoutes } from './routes/promotions';
import { categoryScheduleRoutes } from './routes/category-schedules';
import { productToolsRoutes } from './routes/product-tools';
import { settingsRoutes } from './routes/settings';
import { appearanceRoutes } from './routes/appearance';
import { releaseRoutes } from './routes/releases';
import { courierRoutes } from './routes/couriers';
import { carrierRoutes } from './routes/carriers';
import { paymentMethodRoutes } from './routes/payment-methods';
import { financialCategoryRoutes } from './routes/financial-categories';
import { coverEventRoutes } from './routes/cover-events';
import { taxRuleRoutes } from './routes/tax-rules';
import { reportsExtraRoutes } from './routes/reports-extra';
import { storeRoutes } from './routes/store';
import { tenantRoutes } from './routes/tenants';
import { companyRegistryRoutes } from './routes/company-registry';
import { contractRoutes } from './routes/contracts';
import { publicContractRoutes } from './routes/public-contracts';
import { courierPortalRoutes } from './routes/courier-portal';
import { planRoutes } from './routes/plans';
import { commercialRoutes } from './routes/commercial';
import { siteRoutes } from './routes/site';
import { siteAdminRoutes } from './routes/site-admin';
import { intelligenceRoutes } from './routes/intelligence';
import { profitRoutes } from './routes/profit';
import { pricingRoutes } from './routes/pricing';
import { tefRoutes } from './routes/tef';
import { aiRoutes } from './routes/ai';
import { redactCosts } from './lib/redact';
import { leadPublicRoutes, supportAdminRoutes, supportRoutes } from './routes/support';
import { commercialBillingRoutes } from './routes/commercial-billing';
import { homologationRoutes } from './routes/homologations';
import { commercialReportsRoutes } from './routes/commercial-reports';
import { dashboardRoutes } from './routes/dashboard';
import { commandCenterRoutes } from './routes/command-center';
import { employeeRoutes } from './routes/employees';
import { productRoutes } from './routes/products';
import { productionRoutes } from './routes/production';
import { orderRoutes } from './routes/orders';
import { posTerminalRoutes } from './routes/pos-terminal';
import { unitRoutes } from './routes/units';
import { inventoryRoutes } from './routes/inventory';
import { cashRoutes } from './routes/cash';
import { deliveryRoutes } from './routes/delivery';
import { whatsappRoutes } from './routes/whatsapp';
import { waRoutes as waComunicacaoRoutes } from './routes/wa-comunicacao';
import { financialRoutes } from './routes/financial';
import { reportsRoutes } from './routes/reports';
import { printingRoutes } from './routes/printing';
import { printAgentRoutes } from './routes/print-agent';
import { tableRoutes } from './routes/tables';
import { tableRequestRoutes } from './routes/table-requests';
import { alertRoutes } from './routes/alerts';
import { notificationRoutes } from './routes/notifications';
import { commissionRoutes } from './routes/commissions';
import { networkRoutes } from './routes/network';
import { guideRoutes } from './routes/guide';
import { assistantRoutes } from './routes/assistant';
import { platformAiRoutes } from './routes/platform-ai';
import { aiCoreRoutes } from './routes/ai-core';
import { bankReconciliationRoutes } from './routes/bank-reconciliation';
import { publicRoutes } from './routes/public';
import { customerRoutes } from './routes/customers';
import { purchasingRoutes } from './routes/purchasing';
import { couponRoutes } from './routes/coupons';
import { reservationRoutes } from './routes/reservations';
import { catalogRoutes } from './routes/catalog';
import { userRoutes } from './routes/users';
import { shiftRoutes } from './routes/shifts';
import { qualityRoutes } from './routes/quality';
import { paymentRoutes, paymentWebhookRoutes } from './routes/payments';
import { fiscalRoutes } from './routes/fiscal';
import { fiscalRegistryRoutes } from './routes/fiscal-registry';
import { inboundRoutes, integrationRoutes } from './routes/integrations';
import { keetaWebhookRoutes } from './routes/keeta-webhook';
import { rappiWebhookRoutes } from './routes/rappi-webhook';
import { rmConnectRoutes } from './routes/rm-connect';
import { auditRoutes } from './routes/audit';
import { webhookRoutes } from './routes/webhooks';
import { apiCredentialRoutes } from './routes/api-credentials';
import { openApiRoutes } from './routes/open-api';
import { mobileRoutes } from './routes/mobile';
import { accessRoutes } from './routes/access';
import { registerProviders } from './providers.config';
import { embeddedWorkerEnabled, startEmbeddedWorker } from './lib/worker-runtime';
import { STORE_IMAGE_KINDS } from './lib/store-images';

export const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet());
export function parseAllowedOrigins(config: string | undefined): string[] {
  const origins = (config ?? '').split(',').map(origin => origin.trim()).filter(Boolean);
  for (const origin of origins) {
    let valid = false;
    try { const url = new URL(origin); valid = ['http:', 'https:'].includes(url.protocol) && url.origin === origin; } catch { /* Invalid origin. */ }
    if (!valid) throw new Error('CORS_ORIGIN must contain exact HTTP(S) origins');
  }
  return origins;
}
// The Next apps proxy browser calls with their own Origin, so the configured app URLs are always allowed.
const appOrigins = [process.env.RM_RESTAURANT_URL, process.env.RM_ADMIN_URL].flatMap(value => { try { return value ? [new URL(value).origin] : []; } catch { return []; } });
const allowedOrigins = [...new Set([...parseAllowedOrigins(process.env.CORS_ORIGIN), ...appOrigins])];
// Outside production, local dev servers and the cloud preview hosts the app is served from are allowed; an arbitrary origin is never reflected.
const localDevOrigin = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
const previewOrigin = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:vercel\.run|p3\.mlaiworld\.com|p6\.mlaiworld\.com)$/i;
export const originAllowed = (origin: string) => allowedOrigins.includes(origin) || (process.env.NODE_ENV !== 'production' && (localDevOrigin.test(origin) || previewOrigin.test(origin)));
app.use(cors({
  origin: (origin, callback) => { if (!origin || originAllowed(origin)) return callback(null, true); return callback(new OriginNotAllowedError()); },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Unit-Id', 'X-CSRF-Token', 'X-API-Key', 'X-Request-Id', 'Idempotency-Key', 'X-Checkout-Token', 'Asaas-Access-Token'],
  maxAge: 600,
}));
const productImagePath = new RegExp(`^/store/[^/]+/(?:products/[^/]+/image|image/(?:${STORE_IMAGE_KINDS.join('|')}))$`);
const limiterMessage = { message: 'Too many requests. Try again later.' };
const printAgentPaths = '/print-agent';
const machinePaths = ['/print-agent', '/public', '/inbound', '/payments/webhook', '/open', '/site', '/site-admin'];
// The print agent polls continuously from the restaurant network, so it has its own budget instead of the shared API one.
// The browser reaches the API through the Next proxy, so every user shares one IP: signed-in staff are limited per user (a screen makes several calls and
// the order monitor polls), while callers without a valid session keep the strict per-IP budget.
app.use('/api/v1', (req, res, next) => { res.locals.sessionKey = sessionRateKey(req); next(); });
app.use('/api/v1', rateLimit({ windowMs: 15 * 60 * 1000, limit: 3000, standardHeaders: 'draft-7', legacyHeaders: false, message: limiterMessage, keyGenerator: (_req, res) => res.locals.sessionKey, skip: (req, res) => !res.locals.sessionKey || machinePaths.some(prefix => req.path.startsWith(prefix)) }));
// The host's health check hits /health every few seconds: it is never rate limited, a 429 there would make the host think the service is down and restart it.
app.use('/api/v1', rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false, message: limiterMessage, skip: (req, res) => Boolean(res.locals.sessionKey) || req.path === '/health' || req.path === '/health/live' || machinePaths.some(prefix => req.path.startsWith(prefix)) }));
app.use(`/api/v1${printAgentPaths}`, rateLimit({ windowMs: 15 * 60 * 1000, limit: 1500, standardHeaders: 'draft-7', legacyHeaders: false, message: limiterMessage }));
app.use('/api/v1/inbound', rateLimit({ windowMs: 15 * 60 * 1000, limit: 1000, standardHeaders: 'draft-7', legacyHeaders: false, message: limiterMessage }));
app.use('/api/v1/payments/webhook', rateLimit({ windowMs: 15 * 60 * 1000, limit: 1000, standardHeaders: 'draft-7', legacyHeaders: false, message: limiterMessage }));
// Signing pages have their own limits: browsers reach the API through the shared proxy address, so a per-IP budget of 100 would let a few signers lock each other out.
// Per IP the budget is generous; per link (the token in the path) it is tight, which is what stops abuse of one invitation.
const signingPaths = /^\/contracts\//;
app.use('/api/v1/public/contracts', rateLimit({ windowMs: 15 * 60 * 1000, limit: 1000, standardHeaders: 'draft-7', legacyHeaders: false, message: limiterMessage }));
app.use('/api/v1/public/contracts', rateLimit({ windowMs: 15 * 60 * 1000, limit: 90, standardHeaders: 'draft-7', legacyHeaders: false, message: limiterMessage, keyGenerator: req => `contract-link:${req.path.split('/')[1] ?? ''}` }));
// What a customer does on the virtual store or at a table. Each kind has a budget of its own, per restaurant (or table) and address: a page that follows its order or builds a cart must not use up
// the strict budget of everything else under /public, and customers of different restaurants that share a network address (the Next proxy, a restaurant's Wi-Fi) must not share one budget.
export function customerBudget(method: string, path: string): 'read' | 'quote' | 'track' | 'write' | 'account' | null {
  if (method === 'GET' && /^\/(?:store\/[^/]+|tables\/[^/]+\/menu)$/.test(path)) return 'read';
  if (method === 'POST' && /^\/store\/[^/]+\/quote$/.test(path)) return 'quote';
  if (method === 'GET' && /^\/(?:store\/[^/]+\/orders\/[^/]+|tables\/[^/]+\/orders|courier\/)/.test(path)) return 'track';
  if (method === 'POST' && /^\/(?:store|tables)\/[^/]+\/orders$/.test(path)) return 'write';
  if (/^\/store\/[^/]+\/account(?:\/.*)?$/.test(path)) return 'account';
  return null;
}
const customerLimiter = (limit: number) => rateLimit({ windowMs: 15 * 60 * 1000, limit, standardHeaders: 'draft-7', legacyHeaders: false, message: limiterMessage, keyGenerator: req => `${req.ip}:${req.path.split('/')[2] ?? ''}` });
const customerLimiters = { read: customerLimiter(1200), quote: customerLimiter(1200), track: customerLimiter(1500), write: customerLimiter(60), account: customerLimiter(120) };
app.use('/api/v1/public', (req, res, next) => { const kind = customerBudget(req.method, req.path); return kind ? customerLimiters[kind](req, res, next) : next(); });
app.use('/api/v1/public', rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, standardHeaders: 'draft-7', legacyHeaders: false, message: limiterMessage, skip: req => productImagePath.test(req.path) || signingPaths.test(req.path) || customerBudget(req.method, req.path) !== null }));
app.use('/api/v1/public', rateLimit({ windowMs: 15 * 60 * 1000, limit: 1000, standardHeaders: 'draft-7', legacyHeaders: false, message: limiterMessage, skip: req => !productImagePath.test(req.path) }));
// Webhook signatures are verified over the exact bytes received, so this path must bypass JSON parsing.
app.use('/api/v1/payments/webhook', express.raw({ type: () => true, limit: '256kb' }), paymentWebhookRoutes);
// Keeta Open Delivery webhooks (POST /inbound/keeta/newEvent and /inbound/keeta/authorization): the official
// X-App-Signature is the HMAC of the RAW body, so this path also bypasses the JSON parser.
app.use('/api/v1/inbound/keeta', express.raw({ type: () => true, limit: '256kb' }), keetaWebhookRoutes);
// Rappi webhooks (POST /inbound/rappi/events): the official signature covers "{timestamp}.{rawBody}", same rule.
app.use('/api/v1/inbound/rappi', express.raw({ type: () => true, limit: '256kb' }), rappiWebhookRoutes);
app.use(express.json({ limit: '1mb' }));
// Internal relay of live events between API instances (Render). Protected by the shared LIVE_BUS_SECRET header.
app.post('/api/v1/internal/live/relay', (req, res) => {
  const secret = process.env.LIVE_BUS_SECRET;
  const provided = req.headers['x-live-bus-secret'];
  if (!secret || typeof provided !== 'string' || provided.length !== secret.length || !timingSafeEqual(Buffer.from(provided), Buffer.from(secret))) return res.status(403).json({ message: 'Forbidden' });
  const body = req.body as { channels?: unknown; type?: unknown; data?: unknown; tenantId?: unknown; unitId?: unknown };
  if (!Array.isArray(body?.channels) || typeof body.type !== 'string') return res.status(400).json({ message: 'Invalid event' });
  const channels = body.channels.filter((channel): channel is string => typeof channel === 'string');
  deliverLiveEvent(channels, { type: body.type, data: body.data && typeof body.data === 'object' ? body.data as Record<string, unknown> : {}, tenantId: typeof body.tenantId === 'string' ? body.tenantId : null, unitId: typeof body.unitId === 'string' ? body.unitId : null });
  return res.json({ ok: true });
});
registerProviders();
// `commit` lets a deploy be proven from outside: it is the release the Render instance is actually running.
const healthBase = () => ({ service: 'rm-restaurant-api', version: '1.0.0', commit: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null, uptimeSeconds: Math.round(process.uptime()), unhandledRejections: processGuardCounts().unhandledRejections });
// Liveness: the process is answering. Never touches the database, so a dependency hiccup does not make the host kill a
// server that is running fine.
app.get('/api/v1', (_req, res) => {
  res.json({ service: 'rm-restaurant-api', version: '1.0.0', status: 'ok', health: '/api/v1/health' });
});
app.get('/api/v1/health/live', (_req, res) => res.json({ status: 'ok' }));
// Readiness — also the host health check (/api/v1/health): 200 only when the database accepts a trivial query; 503 with
// database.ok=false otherwise (never a healthy 200 for an instance that cannot serve its users). The probe has a short
// timeout, cannot crash the process, and repeated failures are logged once a minute.
let lastReadinessFailureLogAt = 0;
app.get('/api/v1/health', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const report = await readiness(prisma);
  if (!report.ready && Date.now() - lastReadinessFailureLogAt >= 60_000) {
    lastReadinessFailureLogAt = Date.now();
    console.error(`[api] readiness check failed: database unreachable${report.database.code ? ` (${report.database.code})` : ''}`);
  }
  // Public readiness answers with a single status: version, commit, uptime and database details stay in the protected diagnostic route.
  return res.status(report.ready ? 200 : 503).json({ status: report.ready ? 'ok' : 'unavailable' });
});
// Detailed diagnostics (release commit, uptime, database report, worker heartbeat) are only for the platform master session or a monitoring call carrying HEALTH_CHECK_TOKEN.
const healthDetailAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const expected = process.env.HEALTH_CHECK_TOKEN;
  const provided = req.headers['x-health-token'];
  if (expected && typeof provided === 'string' && provided.length === expected.length && timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) return next();
  return requireAuth(req, res, error => {
    if (error) return next(error);
    if (req.auth?.role !== UserRole.MASTER_ADMIN) return res.status(403).json({ message: 'Forbidden' });
    return next();
  });
};
app.get('/api/v1/health/detail', healthDetailAuth, async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  const report = await readiness(prisma);
  let worker: unknown = null;
  try { worker = await readWorkerHealth(prisma); } catch (error) { console.error('worker health could not be read:', error instanceof Error ? error.message : error); worker = { status: 'unknown', service: 'rm-restaurant-worker' }; }
  return res.status(report.ready ? 200 : 503).json({ ...healthBase(), status: report.ready ? 'ok' : 'unavailable', database: report.database, checkedAt: report.checkedAt, worker });
});
// Tells a worker that is really processing (fresh heartbeat, every task succeeding) from one that is merely "Live" on the host: 200 only when it is up.
// Kept apart from the health check above, which the host uses to restart the API and must not depend on the worker or the database. Protected like /health/detail.
app.get('/api/v1/health/worker', healthDetailAuth, async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const health = await readWorkerHealth(prisma);
    return res.status(health.status === 'up' ? 200 : 503).json(health);
  } catch (error) {
    console.error('worker health could not be read:', error instanceof Error ? error.message : error);
    return res.status(503).json({ status: 'unknown', service: 'rm-restaurant-worker', reason: 'the worker status could not be read' });
  }
});
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/tenants', tenantRoutes);
app.use('/api/v1/company-registry', companyRegistryRoutes);
app.use('/api/v1/contracts', contractRoutes);
app.use('/api/v1/migrations', migrationRoutes);
app.use('/api/v1/plans', planRoutes);
app.use('/api/v1/intelligence', intelligenceRoutes);
app.use('/api/v1/profit', profitRoutes);
app.use('/api/v1/pricing', pricingRoutes);
app.use('/api/v1/tef', tefRoutes);
app.use('/api/v1/ai', aiRoutes);
app.use('/api/v1/support', supportRoutes);
app.use('/api/v1/commercial', supportAdminRoutes);
app.use('/api/v1/commercial', commercialRoutes);
app.use('/api/v1/commercial', commercialBillingRoutes);
app.use('/api/v1/commercial/reports', commercialReportsRoutes);
app.use('/api/v1/homologations', homologationRoutes);
// Profiles without financial permission never receive cost fields from operational routers.
for (const mount of ['products', 'inventory', 'orders', 'production', 'tables', 'delivery', 'catalog', 'dashboard']) app.use(`/api/v1/${mount}`, redactCosts);
app.use('/api/v1/units', unitRoutes);
app.use('/api/v1/dashboard', dashboardRoutes);
app.use('/api/v1/command-center', commandCenterRoutes);
app.use('/api/v1/employees', employeeRoutes);
app.use('/api/v1/products', productRoutes);
app.use('/api/v1/production', productionRoutes);
app.use('/api/v1/orders', orderRoutes);
app.use('/api/v1/pos-terminal', posTerminalRoutes);
app.use('/api/v1/inventory', inventoryRoutes);
app.use('/api/v1/cash', cashRoutes);
app.use('/api/v1/delivery', deliveryRoutes);
app.use('/api/v1/whatsapp', whatsappRoutes);
app.use('/api/v1/whatsapp/comunicacao', waComunicacaoRoutes);
app.use('/api/v1/financial', financialRoutes);
app.use('/api/v1/reports', reportsRoutes);
app.use('/api/v1/reports', reportsExtraRoutes);
app.use('/api/v1/printing', printingRoutes);
app.use('/api/v1/print-agent', printAgentRoutes);
app.use('/api/v1/tables', tableRoutes);
app.use('/api/v1/table-requests', tableRequestRoutes);
// Central Global de Atendimento e Alertas: feed único que a camada global consome em qualquer tela do RM Restaurant.
app.use('/api/v1/alerts', alertRoutes);
app.use('/api/v1/notifications', notificationRoutes);
app.use('/api/v1/commissions', commissionRoutes);
app.use('/api/v1/network', networkRoutes);
app.use('/api/v1/guide', guideRoutes);
app.use('/api/v1/assistant', assistantRoutes);
app.use('/api/v1/platform/ai', platformAiRoutes);
app.use('/api/v1/platform/ai-core', aiCoreRoutes);
app.use('/api/v1/bank-reconciliation', bankReconciliationRoutes);
app.use('/api/v1/public/leads', leadPublicRoutes);
// Electronic signature pages: the individual token in the path is the credential (see routes/public-contracts.ts).
app.use('/api/v1/public/contracts', publicContractRoutes);
// RM Entregador: portal público exclusivo do entregador por link seguro individual e acompanhamento do cliente por token.
app.use('/api/v1/public/courier', courierPortalRoutes);
app.use('/api/v1/public/store', storeRoutes);
app.use('/api/v1/public', publicRoutes);
app.use('/api/v1/customers', customerRoutes);
app.use('/api/v1/purchasing', purchasingRoutes);
app.use('/api/v1/coupons', couponRoutes);
app.use('/api/v1/reservations', reservationRoutes);
app.use('/api/v1/catalog', catalogRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/shifts', shiftRoutes);
app.use('/api/v1/quality', qualityRoutes);
app.use('/api/v1/payments', paymentRoutes);
app.use('/api/v1/fiscal', fiscalRoutes);
app.use('/api/v1/fiscal-registry', fiscalRegistryRoutes);
app.use('/api/v1/integrations', integrationRoutes);
app.use('/api/v1/rm-connect', rmConnectRoutes);
app.use('/api/v1/audit', auditRoutes);
app.use('/api/v1/webhooks', webhookRoutes);
app.use('/api/v1/api-credentials', apiCredentialRoutes);
app.use('/api/v1/open', openApiRoutes);
app.use('/api/v1/mobile', mobileRoutes);
app.use('/api/v1/access', accessRoutes);
app.use('/api/v1/scale', scaleRoutes);
app.use('/api/v1/promotions', promotionRoutes);
app.use('/api/v1/category-schedules', categoryScheduleRoutes);
app.use('/api/v1/product-tools', productToolsRoutes);
app.use('/api/v1/settings', settingsRoutes);
app.use('/api/v1/appearance', appearanceRoutes);
app.use('/api/v1/releases', releaseRoutes);
app.use('/api/v1/couriers', courierRoutes);
app.use('/api/v1/carriers', carrierRoutes);
app.use('/api/v1/payment-methods', paymentMethodRoutes);
app.use('/api/v1/financial-categories', financialCategoryRoutes);
app.use('/api/v1/cover-events', coverEventRoutes);
app.use('/api/v1/tax-rules', taxRuleRoutes);
app.use('/api/v1/inbound', inboundRoutes);
app.use('/api/v1/site', siteRoutes);
app.use('/api/v1/site-admin', siteAdminRoutes);
app.use((_req, res) => res.status(404).json({ message: 'Not found' }));
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error instanceof OriginNotAllowedError) return res.status(403).json({ message: 'Origin not allowed' });
  const configFailure = databaseConfigFailure(error);
  if (configFailure) {
    console.error(error);
    return res.status(configFailure.status).json({ message: configFailure.message, code: configFailure.code });
  }
  if (typeof error === 'object' && error !== null && 'type' in error) {
    if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON body' });
    if (error.type === 'entity.too.large') return res.status(413).json({ message: 'JSON body too large' });
  }
  console.error(error);
  return res.status(500).json({ message: 'Internal server error' });
});

class OriginNotAllowedError extends Error {}

if (require.main === module) {
  assertProductionEnv();
  // The API also hosts the WhatsApp sessions and (in production without a dedicated worker) the worker loops: an
  // unawaited rejection from a socket or a database hiccup must never take the whole server down (the dedicated worker
  // has the same guard). Uncaught exceptions still exit, so the host restarts a clean process.
  installProcessGuard();
  const port = Number(process.env.PORT || 4000);
  const server = app.listen(port, () => console.log(`RM Restaurant API listening on port ${port}`));
  startAiConfigRefresh(prisma);
  ensurePermissionRegistry().catch(error => console.error('permission registry sync failed:', error instanceof Error ? error.message : error));
  ensureModuleCatalogOnce().then(created => { if (created) console.log(`module catalog: ${created} module(s) added automatically`); }).catch(error => console.error('module catalog sync failed:', error instanceof Error ? error.message : error));
  ensureCommandCenterGrants().then(granted => { if (granted) console.log(`command center: module granted to ${granted} company(ies) automatically`); }).catch(error => console.error('command center provisioning failed:', error instanceof Error ? error.message : error));
  // In 'api' mode (default outside production) this process also owns the WhatsApp Web sessions and releases scheduled orders.
  let manager: WhatsappSessionManager | null = null;
  if (runsInApi()) {
    manager = new WhatsappSessionManager(prisma);
    setActiveWhatsappManager(manager);
    manager.start().catch(error => console.error('WhatsApp session manager not started:', error instanceof Error ? error.message : error));
  }
  // No separate worker service (a free plan)? The API runs the worker tasks itself; a running dedicated worker always takes precedence (see lib/worker-runtime.ts).
  const embedded = embeddedWorkerEnabled() ? startEmbeddedWorker(prisma, manager) : null;
  // Orderly shutdown: stop accepting connections, stop the background work (worker loops, WhatsApp sockets), release
  // the database pool and exit. A stuck step can never block the exit forever — the host has its own grace period.
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[api] ${signal} received: closing the server and stopping background work`);
    const force = setTimeout(() => { console.error('[api] shutdown took too long: forcing exit'); process.exit(1); }, 25_000);
    force.unref();
    await new Promise<void>(resolve => {
      const grace = setTimeout(() => { server.closeAllConnections?.(); resolve(); }, 3_000);
      grace.unref();
      server.close(() => { clearTimeout(grace); resolve(); });
      server.closeIdleConnections?.();
    });
    await Promise.allSettled([embedded?.stop(), manager?.stop()]);
    await prisma.$disconnect().catch(() => undefined);
    clearTimeout(force);
    process.exit(0);
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => { void shutdown(signal); });
}
