import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { createAttemptLimiter } from '../lib/attempt-limiter';
import { expireIfIdle, LoyaltyError, redeemPoints } from '../lib/loyalty';
import { normalizePhone } from '../lib/order-engine';
import { loadSettings } from '../lib/settings';
import { AccountError, accountView, findCustomerByPhone, queueAccessCode, readCustomerToken, SESSION_HOURS, signCustomerToken, updateProfile } from '../lib/store-account';
import { accessCode, validAccessCode } from '../lib/account-code';
import { resolveStore } from '../lib/store-resolve';
import { whatsappIsConnected } from '../lib/whatsapp-order-notice';

// "Minha Conta" of the virtual store, mounted under /public/store/:slug/account. A customer sees only their own record: the token proves a phone they received a code on,
// names the restaurant and the customer, and is read here only; nothing in it opens a staff route.
export const storeAccountRoutes = Router({ mergeParams: true });

// A code is asked for a few times per phone and guessed a few times per phone: both counters are per restaurant and phone, so one customer cannot lock another restaurant's customers out.
const codeRequests = createAttemptLimiter(3, 15 * 60_000);
const codeGuesses = createAttemptLimiter(5, 15 * 60_000);

const phoneSchema = z.string().trim().min(8).max(30);
// The router is mounted under /:slug (mergeParams), which the typed params of this file do not know about.
const slugOf = (req: Request) => String((req.params as Record<string, string | undefined>).slug ?? '');

async function requireCustomer(req: Request, res: Response, next: NextFunction) {
  try {
    const store = await resolveStore(slugOf(req));
    if (!store) return res.status(404).json({ message: 'Store not found' });
    const header = req.headers.authorization ?? '';
    const claims = header.startsWith('Bearer ') ? readCustomerToken(header.slice(7).trim()) : null;
    if (!claims || claims.tenantId !== store.tenant.id) return res.status(401).json({ message: 'Session expired' });
    const customer = await prisma.customer.findFirst({ where: { id: claims.customerId, tenantId: store.tenant.id, active: true } });
    if (!customer) return res.status(401).json({ message: 'Session expired' });
    res.locals.store = store; res.locals.customer = customer;
    return next();
  } catch (error) { return next(error); }
}

// Whether this restaurant can deliver a code right now (its WhatsApp number is connected). The page asks before offering the login.
storeAccountRoutes.get('/availability', async (req, res, next) => {
  try {
    const store = await resolveStore(slugOf(req));
    if (!store) return res.status(404).json({ message: 'Store not found' });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ codeByWhatsapp: await whatsappIsConnected(prisma, store.tenant.id) });
  } catch (error) { return next(error); }
});

// The answer is the same whether the phone is registered or not, so the form cannot be used to find out who is a customer.
storeAccountRoutes.post('/code', async (req, res, next) => {
  try {
    const parsed = z.object({ phone: phoneSchema }).safeParse(req.body);
    const phone = parsed.success ? normalizePhone(parsed.data.phone) : null;
    if (!phone) return res.status(400).json({ message: 'INVALID_PHONE' });
    const store = await resolveStore(slugOf(req));
    if (!store) return res.status(404).json({ message: 'Store not found' });
    const key = `${store.tenant.id}:${phone}`;
    if (codeRequests.blockedFor(key) > 0) return res.status(429).json({ message: 'TOO_MANY_CODES' });
    if (!await whatsappIsConnected(prisma, store.tenant.id)) return res.status(503).json({ message: 'CODE_CHANNEL_UNAVAILABLE' });
    codeRequests.fail(key);
    const customer = await findCustomerByPhone(prisma, store.tenant.id, phone);
    if (customer) {
      const settings = await loadSettings(prisma, store.tenant.id);
      await queueAccessCode(prisma, { tenantId: store.tenant.id, toPhone: customer.phone, restaurant: settings.company.tradeName || store.tenant.name, code: accessCode(store.tenant.id, customer.phone) });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(202).json({ sent: true, minutes: 10 });
  } catch (error) { return next(error); }
});

storeAccountRoutes.post('/session', async (req, res, next) => {
  try {
    const parsed = z.object({ phone: phoneSchema, code: z.string().trim().regex(/^\d{6}$/) }).safeParse(req.body);
    const phone = parsed.success ? normalizePhone(parsed.data.phone) : null;
    if (!parsed.success || !phone) return res.status(400).json({ message: 'INVALID_CODE' });
    const store = await resolveStore(slugOf(req));
    if (!store) return res.status(404).json({ message: 'Store not found' });
    const key = `${store.tenant.id}:${phone}`;
    if (codeGuesses.blockedFor(key) > 0) return res.status(429).json({ message: 'TOO_MANY_ATTEMPTS' });
    const customer = await findCustomerByPhone(prisma, store.tenant.id, phone);
    if (!customer || !validAccessCode(store.tenant.id, customer.phone, parsed.data.code)) { codeGuesses.fail(key); return res.status(401).json({ message: 'INVALID_CODE' }); }
    codeGuesses.reset(key);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ token: signCustomerToken(store.tenant.id, customer.id), expiresInHours: SESSION_HOURS });
  } catch (error) { return next(error); }
});

async function view(res: Response) {
  const { store, customer } = res.locals as { store: NonNullable<Awaited<ReturnType<typeof resolveStore>>>; customer: { id: string } };
  const settings = await loadSettings(prisma, store.tenant.id);
  // Points that expired for lack of purchases are written off before they are shown, like in the restaurant's own screens.
  await prisma.$transaction(tx => expireIfIdle(tx, store.tenant.id, customer.id, settings.loyalty));
  const fresh = await prisma.customer.findFirstOrThrow({ where: { id: customer.id, tenantId: store.tenant.id } });
  return accountView(prisma, { tenantId: store.tenant.id, customer: fresh, settings });
}

storeAccountRoutes.get('/', requireCustomer, async (_req, res, next) => {
  try { res.setHeader('Cache-Control', 'no-store'); return res.json(await view(res)); } catch (error) { return next(error); }
});

storeAccountRoutes.patch('/', requireCustomer, async (req, res, next) => {
  try {
    const parsed = z.object({ name: z.string().trim().min(2).max(160).optional(), document: z.string().trim().max(20).nullable().optional(), address: z.string().trim().max(300).optional() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const { store, customer } = res.locals as { store: { tenant: { id: string } }; customer: { id: string } };
    await updateProfile(prisma, store.tenant.id, customer.id, parsed.data);
    res.setHeader('Cache-Control', 'no-store');
    return res.json(await view(res));
  } catch (error) {
    if (error instanceof AccountError) return res.status(400).json({ message: error.code });
    return next(error);
  }
});

// Cashback: the points become a coupon (single use, fixed value) that the customer applies at checkout like any other coupon.
storeAccountRoutes.post('/redeem', requireCustomer, async (req, res, next) => {
  try {
    const parsed = z.object({ points: z.number().int().positive().max(1_000_000) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed' });
    const { store, customer } = res.locals as { store: { tenant: { id: string } }; customer: { id: string } };
    const settings = await loadSettings(prisma, store.tenant.id);
    const coupon = await prisma.$transaction(tx => redeemPoints(tx, { tenantId: store.tenant.id, customerId: customer.id, points: parsed.data.points, actorUserId: null }, settings.loyalty));
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({ coupon: { code: coupon.code, value: coupon.value, validUntil: coupon.validUntil }, balance: coupon.balance, account: await view(res) });
  } catch (error) {
    if (error instanceof LoyaltyError) return res.status(error.code === 'INSUFFICIENT' || error.code === 'BELOW_MINIMUM' || error.code === 'DISABLED' || error.code === 'NO_VALUE' ? 409 : 400).json({ message: error.code });
    return next(error);
  }
});
