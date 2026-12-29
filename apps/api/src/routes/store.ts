import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { OrderEngineError } from '../lib/order-engine';
import { OrderInventoryError } from '../lib/order-inventory';
import { placeStoreOrder, StoreOrderError, storeRequestKey } from '../lib/store-order';
import { ordersAreAnnouncedByWhatsapp } from '../lib/whatsapp-order-notice';
import { loadSettings } from '../lib/settings';
import { positiveQuantitySchema } from '../lib/money';
import { isStoreOpen } from '../lib/scheduling';
import { loadCatalog, loyaltyView, restaurantProfile } from '../lib/store-catalog';
import { isPublicStoreImageKind } from '../lib/store-images';
import { quoteStoreOrder } from '../lib/store-quote';
import { trackingToken, trackingView, validTrackingToken } from '../lib/order-tracking';
import { createAttemptLimiter } from '../lib/attempt-limiter';
import { resolveStore } from '../lib/store-resolve';
import { orderPayment } from '../lib/store-payment';
import { offeredInStore, paymentOptions, storeView } from '../lib/payment-methods';
import { storeAccountRoutes } from './store-account';
import { samePhone } from '../lib/whatsapp-text';

// Public virtual store (menu link). Mounted without authentication under /public/store; the tenant slug for the admin screen comes from GET /auth/me.
export const storeRoutes = Router();

// "Minha Conta": identification by a code sent to the customer's WhatsApp, profile, VIP class, cashback and history.
storeRoutes.use('/:slug/account', storeAccountRoutes);

storeRoutes.get('/:slug', async (req, res, next) => {
  try {
    const store = await resolveStore(req.params.slug);
    if (!store) return res.status(404).json({ message: 'Store not found' });
    const { tenant, unit } = store;
    const now = new Date();
    const unitScope = { OR: [{ unitId: unit.id }, { unitId: null }] };
    const [settings, categories, zones, methods, profileImages] = await Promise.all([
      loadSettings(prisma, tenant.id),
      loadCatalog(prisma, { tenantId: tenant.id, unitId: unit.id, channel: 'STORE' }, now),
      prisma.deliveryZone.findMany({ where: { tenantId: tenant.id, active: true, ...unitScope }, select: { id: true, name: true, fee: true, minOrder: true, estimatedMinutes: true, neighborhoods: true }, orderBy: { name: 'asc' } }),
      paymentOptions(prisma, tenant.id),
      prisma.storeImage.findMany({ where: { tenantId: tenant.id }, select: { kind: true, updatedAt: true } }),
    ]);
    const { fulfillment, scheduling, store: storeSettings, hours } = settings;
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      restaurant: restaurantProfile(tenant, settings, profileImages),
      open: isStoreOpen(hours, now),
      hours: { timezone: hours.timezone, mode: hours.mode, weekly: hours.weekly },
      fulfillment: {
        allowPickup: fulfillment.allowPickup, allowDelivery: fulfillment.allowDelivery, allowDineIn: fulfillment.allowDineIn, estimatedTime: fulfillment.estimatedTime, pickupMinutes: fulfillment.pickupMinutes, deliveryMinutes: fulfillment.deliveryMinutes,
        deliveryFeeMode: fulfillment.deliveryFeeMode, singleFee: fulfillment.singleFee, minDelivery: fulfillment.minDelivery, freeDeliveryMin: fulfillment.freeDeliveryMin,
      },
      scheduling: { enabled: scheduling.enabled, maxDaysAhead: scheduling.maxDaysAhead, leadTime: scheduling.leadTime, blockedFrom: scheduling.blockedFrom, blockedTo: scheduling.blockedTo, slots: scheduling.slots },
      allowBuyWhenClosed: storeSettings.allowBuyWhenClosed, autoAccept: storeSettings.autoAccept, brandColor: storeSettings.brandColor, metaPixelId: storeSettings.metaPixelId || null,
      storeMode: storeSettings.mode, minorControl: storeSettings.minorControl, subtitle: storeSettings.subtitle.trim(),
      loyalty: loyaltyView(settings.loyalty),
      categories, deliveryZones: zones, paymentMethods: offeredInStore(methods).map(storeView),
    });
  } catch (error) { return next(error); }
});

const itemSchema = z.object({
  productId: z.string().uuid(), quantity: positiveQuantitySchema(20), weightKg: z.number().positive().max(999.999).optional(), withPackaging: z.boolean().optional(), notes: z.string().trim().max(200).optional(),
  modifiers: z.array(z.object({ optionId: z.string().uuid(), quantity: z.number().int().positive().max(20).optional() })).max(20).optional(),
});
const cartSchema = {
  fulfillment: z.enum(['DELIVERY', 'TAKEAWAY']),
  deliveryZoneId: z.string().uuid().optional(),
  couponCode: z.string().trim().min(1).max(40).optional(),
  scheduledFor: z.string().datetime({ offset: true }).optional(),
  // One of the system's payment methods: its id, or "default-<kind>" while the restaurant has not registered its own.
  paymentMethodId: z.string().trim().min(1).max(60).optional(),
  unitId: z.string().uuid().optional(),
  items: z.array(itemSchema).min(1).max(30),
};
const orderSchema = z.object({
  ...cartSchema,
  customer: z.object({ name: z.string().trim().min(1).max(160), phone: z.string().trim().min(8).max(30), document: z.string().trim().max(20).optional() }),
  address: z.string().trim().max(300).optional(),
  notes: z.string().trim().max(300).optional(),
  changeFor: z.number().positive().max(99999).optional(),
  adultConfirmed: z.boolean().optional(),
  // Random key made by the page for this checkout: a retry of the same request returns the order already created.
  requestId: z.string().regex(/^[\w-]{8,64}$/).optional(),
});
const quoteSchema = z.object(cartSchema);

// The price of the cart before the customer commits: same engine as the order (lib/store-quote.ts), nothing is created or reserved.
storeRoutes.post('/:slug/quote', async (req, res, next) => {
  try {
    const parsed = quoteSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const input = parsed.data;
    const store = await resolveStore(req.params.slug, input.unitId);
    if (!store) return res.status(404).json({ message: 'Store not found' });
    const quote = await quoteStoreOrder(prisma, { tenantId: store.tenant.id, unitId: store.unit.id, fulfillment: input.fulfillment, items: input.items, couponCode: input.couponCode, deliveryZoneId: input.deliveryZoneId, scheduledFor: input.scheduledFor ? new Date(input.scheduledFor) : undefined, paymentMethodId: input.paymentMethodId });
    res.setHeader('Cache-Control', 'no-store');
    return res.json(quote);
  } catch (error) { return next(error); }
});

storeRoutes.get('/:slug/image/:kind', async (req, res, next) => {
  try {
    const store = await resolveStore(req.params.slug); if (!store) return res.status(404).end();
    if (!isPublicStoreImageKind(req.params.kind)) return res.status(404).end();
    const image = await prisma.storeImage.findUnique({ where: { tenantId_kind: { tenantId: store.tenant.id, kind: req.params.kind } } }); if (!image) return res.status(404).end();
    res.setHeader('Content-Type', image.contentType); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'public, max-age=300');
    return res.send(Buffer.from(image.data));
  } catch (error) { return next(error); }
});

// Product photos are public by design (they are on the menu); only active products of a live store are served.
storeRoutes.get('/:slug/products/:productId/image', async (req, res, next) => {
  try {
    const store = await resolveStore(req.params.slug); if (!store) return res.status(404).end();
    if (!/^[0-9a-f-]{36}$/.test(req.params.productId)) return res.status(404).end();
    const image = await prisma.productImage.findFirst({ where: { productId: req.params.productId, product: { tenantId: store.tenant.id, active: true } } });
    if (!image) return res.status(404).end();
    res.setHeader('Content-Type', image.contentType); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'public, max-age=300');
    return res.send(Buffer.from(image.data));
  } catch (error) { return next(error); }
});

storeRoutes.post('/:slug/orders', async (req, res, next) => {
  try {
    const parsed = orderSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const input = parsed.data;
    const store = await resolveStore(req.params.slug, input.unitId);
    if (!store) return res.status(404).json({ message: 'Store not found' });
    const order = await placeStoreOrder(prisma, {
      tenantId: store.tenant.id, unitId: store.unit.id, fulfillment: input.fulfillment, customer: input.customer, address: input.address, deliveryZoneId: input.deliveryZoneId, couponCode: input.couponCode,
      scheduledFor: input.scheduledFor ? new Date(input.scheduledFor) : undefined, notes: input.notes, paymentMethodId: input.paymentMethodId, changeFor: input.changeFor, adultConfirmed: input.adultConfirmed, items: input.items,
      ...(input.requestId ? { origin: { provider: 'LOJA_VIRTUAL', clientRequestId: storeRequestKey(input.customer.phone, input.requestId) } } : {}),
    });
    const whatsappUpdates = await ordersAreAnnouncedByWhatsapp(prisma, store.tenant.id).catch(() => false);
    return res.status(order.duplicate ? 200 : 201).json({
      code: order.code, number: order.number, total: order.total, deliveryFee: order.deliveryFee, scheduledFor: order.scheduledFor, autoAccept: order.autoAccept, whatsappUpdates,
      awaitingAcceptance: order.holdReason !== null && order.releasedAt === null, trackingToken: trackingToken(order.id), duplicate: order.duplicate,
    });
  } catch (error) {
    if (error instanceof StoreOrderError) return res.status(error.status).json({ message: error.code });
    if (error instanceof OrderEngineError) return res.status(error.httpStatus).json({ message: error.reason === 'FRACTIONAL_QUANTITY_NOT_ALLOWED' ? 'Este produto não permite quantidade fracionada.' : error.reason === 'PACKAGING_NOT_ALLOWED' ? 'Este produto não permite embalagem.' : error.reason });
    // Stock ran out between the menu and the order: a business answer the store can show, not a server error.
    if (error instanceof OrderInventoryError) return res.status(409).json({ message: error.reason });
    return next(error);
  }
});

// Following an order: with the link kept by the confirmation (token) or with the phone that placed it. Wrong guesses are slowed down per caller.
const trackingFailures = createAttemptLimiter(10, 15 * 60_000);

storeRoutes.get('/:slug/orders/:code', async (req, res, next) => {
  try {
    const store = await resolveStore(req.params.slug); if (!store) return res.status(404).json({ message: 'Order not found' });
    const key = `${req.ip}:${store.tenant.id}`;
    if (trackingFailures.blockedFor(key) > 0) return res.status(429).json({ message: 'Too many attempts. Try again later.' });
    const token = typeof req.query.token === 'string' ? req.query.token.slice(0, 64) : '';
    const phone = typeof req.query.phone === 'string' ? req.query.phone.slice(0, 30) : '';
    const code = req.params.code.trim().toUpperCase();
    const order = /^[A-Z0-9-]{4,40}$/.test(code) ? await prisma.order.findFirst({
      where: { tenantId: store.tenant.id, code, channel: { in: ['DELIVERY', 'TAKEAWAY'] } },
      include: {
        customer: { select: { phone: true } }, deliveryZone: { select: { estimatedMinutes: true } }, deliveryJob: { select: { status: true, address: true, courierName: true } },
        payments: { where: { status: 'CONFIRMED' }, select: { amount: true } },
        items: { where: { parentItemId: null }, orderBy: { createdAt: 'asc' }, include: { product: { select: { name: true } }, modifiers: { select: { name: true, quantity: true } } } },
      },
    }) : null;
    const allowed = order !== null && ((token !== '' && validTrackingToken(order.id, token)) || (phone !== '' && samePhone(order.customer?.phone, phone)));
    if (!order || !allowed) { trackingFailures.fail(key); return res.status(404).json({ message: 'Order not found' }); }
    const settings = await loadSettings(prisma, store.tenant.id);
    res.setHeader('Cache-Control', 'no-store');
    const view = trackingView(order, settings);
    const { payment, pix } = await orderPayment(prisma, order, view.state, { name: settings.company.tradeName || store.tenant.name, city: settings.company.city });
    return res.json({ ...view, payment, pix, contact: { phone: settings.company.phone.trim(), whatsapp: settings.company.whatsapp.trim() } });
  } catch (error) { return next(error); }
});
