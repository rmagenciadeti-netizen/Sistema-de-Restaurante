import { Router } from 'express';
import { OrderChannel, OrderStatus, Prisma, ProductStockOrigin } from '@prisma/client';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { serializable } from '../lib/serializable';
import { createOrder, OrderEngineError } from '../lib/order-engine';
import { OrderInventoryError } from '../lib/order-inventory';
import { recordInsufficientStockAttempt } from '../lib/product-stock';
import { loadCatalog, loyaltyView, restaurantProfile } from '../lib/store-catalog';
import { loadSettings } from '../lib/settings';
import { positiveQuantitySchema } from '../lib/money';

export const MAX_OPEN_ORDERS_PER_TABLE = 10;
export const publicRoutes = Router();

async function resolveTable(qrToken: string) {
  if (!/^[\w-]{20,64}$/.test(qrToken)) return null;
  const table = await prisma.restaurantTable.findUnique({ where: { qrToken }, include: { tenant: { select: { name: true, status: true } }, unit: { select: { id: true, name: true, status: true, serviceFeePercent: true } } } });
  if (!table || !table.active || !['ACTIVE', 'TRIAL'].includes(table.tenant.status) || table.unit.status !== 'ACTIVE') return null;
  return table;
}

// The same menu as the virtual store (lib/store-catalog.ts), seen from a table: no weighed products (they need a scale), service fee of the unit, no delivery.
publicRoutes.get('/tables/:qrToken/menu', async (req, res, next) => {
  try {
    const table = await resolveTable(req.params.qrToken); if (!table) return res.status(404).json({ message: 'Table not found' });
    const settings = await loadSettings(prisma, table.tenantId);
    if (!settings.fulfillment.allowDineIn) return res.status(409).json({ message: 'DINE_IN_DISABLED' });
    const [categories, images, tenant] = await Promise.all([
      loadCatalog(prisma, { tenantId: table.tenantId, unitId: table.unitId, channel: 'TABLE' }),
      prisma.storeImage.findMany({ where: { tenantId: table.tenantId }, select: { kind: true, updatedAt: true } }),
      prisma.tenant.findUniqueOrThrow({ where: { id: table.tenantId }, select: { name: true, slug: true } }),
    ]);
    const profile = restaurantProfile(tenant, settings, images, 'menu');
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      restaurant: profile.name, unit: table.unit.name, table: table.label, serviceFeePercent: table.unit.serviceFeePercent,
      profile, brandColor: settings.store.brandColor, storeMode: settings.store.mode, subtitle: settings.store.subtitle.trim(), loyalty: loyaltyView(settings.loyalty),
      awaitingConfirmation: settings.fulfillment.qrConfirmation, hours: { timezone: settings.hours.timezone, mode: settings.hours.mode, weekly: settings.hours.weekly }, categories,
    });
  } catch (error) { return next(error); }
});

const orderSchema = z.object({
  customerName: z.string().min(1).max(160).optional(),
  customerPhone: z.string().max(30).optional(),
  marketingConsent: z.boolean().optional(),
  items: z.array(z.object({ productId: z.string().uuid(), quantity: positiveQuantitySchema(20), withPackaging: z.boolean().optional(), notes: z.string().max(200).optional(), modifiers: z.array(z.object({ optionId: z.string().uuid(), quantity: z.number().int().positive().max(20).optional() })).max(20).optional() })).min(1).max(30),
});
publicRoutes.post('/tables/:qrToken/orders', async (req, res, next) => {
  try {
    const parsed = orderSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    if (parsed.data.customerPhone && !parsed.data.customerName) return res.status(400).json({ message: 'customerName is required with customerPhone' });
    const table = await resolveTable(req.params.qrToken); if (!table) return res.status(404).json({ message: 'Table not found' });
    const settings = await loadSettings(prisma, table.tenantId);
    if (!settings.fulfillment.allowDineIn) return res.status(409).json({ message: 'DINE_IN_DISABLED' });
    const open = await prisma.order.count({ where: { tableId: table.id, status: { in: [OrderStatus.OPEN, OrderStatus.PREPARING, OrderStatus.READY] } } });
    if (open >= MAX_OPEN_ORDERS_PER_TABLE) return res.status(429).json({ message: 'Too many open orders for this table. Call a waiter.' });
    const { customerName, customerPhone, marketingConsent, items } = parsed.data;
    const order = await serializable(prisma, tx => createOrder(tx, {
      tenantId: table.tenantId, unitId: table.unitId, channel: OrderChannel.TABLE, tableId: table.id, items, notifyCustomer: false, holdForConfirmation: settings.fulfillment.qrConfirmation,
      distributionChannel: 'DIGITAL_MENU', stockOrigin: ProductStockOrigin.DIGITAL_MENU,
      customer: customerName ? { name: customerName, phone: customerPhone, marketingConsent, untrusted: true } : undefined,
    }));
    return res.status(201).json({ id: order.id, code: order.code, number: order.number, status: order.status, total: order.total, serviceFee: order.serviceFee, awaitingConfirmation: settings.fulfillment.qrConfirmation });
  } catch (error) {
    if (error instanceof OrderEngineError) return res.status(error.httpStatus).json({ message: error.reason === 'FRACTIONAL_QUANTITY_NOT_ALLOWED' ? 'Este produto não permite quantidade fracionada.' : error.reason === 'PACKAGING_NOT_ALLOWED' ? 'Este produto não permite embalagem.' : error.reason });
    if (error instanceof OrderInventoryError) {
      if (error.reason === 'INSUFFICIENT_STOCK') {
        const table = await resolveTable(req.params.qrToken).catch(() => null);
        if (table) await recordInsufficientStockAttempt(prisma, { tenantId: table.tenantId, channel: 'DIGITAL_MENU', ...error.detail });
      }
      return res.status(409).json({ message: error.reason });
    }
    return next(error);
  }
});

// What the customer sees on the table: the open account (orders still in progress, plus refusals of the last 2 hours) and the calls already made.
publicRoutes.get('/tables/:qrToken/orders', async (req, res, next) => {
  try {
    const table = await resolveTable(req.params.qrToken); if (!table) return res.status(404).json({ message: 'Table not found' });
    const since = new Date(Date.now() - 2 * 3_600_000);
    const [orders, requests] = await Promise.all([
      prisma.order.findMany({
        where: { tableId: table.id, tenantId: table.tenantId, OR: [{ status: { in: [OrderStatus.OPEN, OrderStatus.PREPARING, OrderStatus.READY] } }, { status: OrderStatus.CANCELLED, updatedAt: { gte: since } }] },
        orderBy: { createdAt: 'asc' }, take: 50,
        select: { id: true, code: true, status: true, holdReason: true, releasedAt: true, total: true, serviceFee: true, createdAt: true, items: { where: { parentItemId: null }, select: { id: true, quantity: true, status: true, product: { select: { name: true } } } } },
      }),
      prisma.tableRequest.findMany({ where: { tableId: table.id, status: 'OPEN' }, select: { type: true, createdAt: true } }),
    ]);
    const open = orders.filter(order => order.status !== OrderStatus.CANCELLED);
    return res.json({
      table: table.label,
      orders: orders.map(order => ({ id: order.id, code: order.code, status: order.status, awaitingConfirmation: order.holdReason === 'QR_CONFIRMATION' && order.releasedAt === null && order.status === OrderStatus.OPEN, refused: order.status === OrderStatus.CANCELLED, total: order.total, createdAt: order.createdAt, items: order.items.map(item => ({ name: item.product.name, quantity: item.quantity, status: item.status })) })),
      accountTotal: open.reduce((sum, order) => sum.add(order.total), new Prisma.Decimal(0)).toFixed(2),
      requests: requests.map(request => request.type),
    });
  } catch (error) { return next(error); }
});

const requestLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 12, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: req => `${req.ip}:${req.params.qrToken}`, message: { message: 'Muitas solicitações. Chame um atendente.' } });
publicRoutes.post('/tables/:qrToken/requests', requestLimiter, async (req, res, next) => {
  try {
    const parsed = z.object({ type: z.enum(['WAITER', 'BILL']), note: z.string().trim().max(120).optional() }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed' });
    const table = await resolveTable(req.params.qrToken); if (!table) return res.status(404).json({ message: 'Table not found' });
    // A repeated tap does not create another call: the open one is kept (and reported as such).
    const existing = await prisma.tableRequest.findFirst({ where: { tableId: table.id, type: parsed.data.type, status: 'OPEN' }, select: { id: true } });
    if (existing) return res.status(200).json({ id: existing.id, type: parsed.data.type, status: 'OPEN', duplicate: true });
    const created = await prisma.tableRequest.create({ data: { tenantId: table.tenantId, unitId: table.unitId, tableId: table.id, type: parsed.data.type, note: parsed.data.note } });
    return res.status(201).json({ id: created.id, type: created.type, status: created.status, duplicate: false });
  } catch (error) { return next(error); }
});

// Click tracking of campaign links sent by WhatsApp: increments the campaign counter and sends the customer to the storefront.
publicRoutes.get('/track/campaign/:campaignId', async (req, res, next) => {
  try {
    const campaignId = req.params.campaignId;
    if (!/^[0-9a-f-]{36}$/i.test(campaignId)) return res.status(400).json({ message: 'Invalid campaign' });
    const campaign = await prisma.marketingCampaign.findUnique({ where: { id: campaignId }, select: { id: true, tenantId: true, status: true } });
    if (!campaign) return res.status(404).json({ message: 'Campaign not found' });
    if (campaign.status !== 'CANCELLED') await prisma.marketingCampaign.update({ where: { id: campaign.id }, data: { clicks: { increment: 1 } } });
    const tenant = await prisma.tenant.findUnique({ where: { id: campaign.tenantId }, select: { slug: true } });
    const base = (process.env.RM_RESTAURANT_URL ?? '').replace(/\/$/, '');
    if (base) return res.redirect(302, tenant?.slug ? `${base}/loja/${tenant.slug}` : base);
    return res.json({ ok: true });
  } catch (error) { return next(error); }
});
