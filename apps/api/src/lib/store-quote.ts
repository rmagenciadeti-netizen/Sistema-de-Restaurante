import { OrderChannel, Prisma, PrismaClient } from '@prisma/client';
import { computeDiscount, couponProblem, OrderEngineError, priceOrderLines, type NewOrderInput } from './order-engine';
import { decideSchedule, isStoreOpen } from './scheduling';
import { loadSettings } from './settings';
import { isProductAvailableOnChannel } from './product-stock';
import { offeredInStore, paymentOptions } from './payment-methods';

export type StoreQuoteInput = {
  tenantId: string; unitId: string;
  fulfillment: 'DELIVERY' | 'TAKEAWAY';
  items: NewOrderInput['items'];
  couponCode?: string; deliveryZoneId?: string; scheduledFor?: Date; paymentMethodId?: string;
};

export type QuoteProblem = { code: string; productId?: string; minOrder?: number };

export type StoreQuote = {
  ok: boolean; problems: QuoteProblem[];
  lines: { index: number; productId: string; name: string; quantity: number; unitPrice: string; total: string }[];
  subtotal: string; discount: string; coupon: { code: string; type: string; value: string } | null;
  baseDeliveryFee: string; deliveryFee: string; freeDelivery: boolean; total: string;
  zone: { id: string; name: string; minOrder: string | null; estimatedMinutes: number | null } | null;
  documentRequired: boolean; minDelivery: number; freeDeliveryMin: number; freeDeliveryRemaining: number | null; estimatedMinutes: number | null;
};

const money = (value: Prisma.Decimal) => value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);

// The price of a cart exactly as the order will be charged, without creating anything: same product prices (unit price, promotions, add-ons, packaging), same coupon rules,
// same delivery rules (zone, single fee, minimums, free delivery) and the same stock. Business problems are returned in `problems`, never thrown, so the store can explain them.
export async function quoteStoreOrder(db: PrismaClient, input: StoreQuoteInput): Promise<StoreQuote> {
  const { tenantId, unitId } = input;
  const now = new Date();
  const settings = await loadSettings(db, tenantId);
  const channel = input.fulfillment === 'DELIVERY' ? OrderChannel.DELIVERY : OrderChannel.TAKEAWAY;
  const fulfillment = settings.fulfillment;
  const problems: QuoteProblem[] = [];
  const result = (extra: Partial<StoreQuote> = {}): StoreQuote => ({
    ok: problems.length === 0, problems, lines: [], subtotal: '0.00', discount: '0.00', coupon: null, baseDeliveryFee: '0.00', deliveryFee: '0.00', freeDelivery: false, total: '0.00', zone: null, documentRequired: false,
    minDelivery: fulfillment.minDelivery, freeDeliveryMin: fulfillment.freeDeliveryMin, freeDeliveryRemaining: null,
    estimatedMinutes: fulfillment.estimatedTime ? (channel === OrderChannel.DELIVERY ? extra.zone?.estimatedMinutes ?? fulfillment.deliveryMinutes : fulfillment.pickupMinutes) : null,
    ...extra,
  });

  if ((channel === OrderChannel.DELIVERY && !fulfillment.allowDelivery) || (channel === OrderChannel.TAKEAWAY && !fulfillment.allowPickup)) problems.push({ code: 'FULFILLMENT_NOT_ALLOWED' });
  if (!input.scheduledFor && !settings.store.allowBuyWhenClosed && !isStoreOpen(settings.hours, now)) problems.push({ code: 'STORE_CLOSED' });
  const quoteIds = [...new Set(input.items.map(item => item.productId))];
  const quoteProducts = await db.product.findMany({
    where: { tenantId, id: { in: quoteIds } },
    select: { id: true, availableDigitalMenu: true, availableVirtualStore: true, availableWhatsappAi: true, availablePosTerminal: true, localOnly: true, isComponent: true },
  });
  if (quoteProducts.length !== quoteIds.length || quoteProducts.some(product => !isProductAvailableOnChannel(product, 'VIRTUAL_STORE'))) {
    problems.push({ code: 'PRODUCTS_UNAVAILABLE' });
    return result();
  }

  let priced: Awaited<ReturnType<typeof priceOrderLines>>;
  try { priced = await priceOrderLines(db, { tenantId, unitId, channel, distributionChannel: 'VIRTUAL_STORE' }, input.items, now); } catch (error) {
    if (error instanceof OrderEngineError) { problems.push({ code: error.reason }); return result(); }
    throw error;
  }
  if (input.scheduledFor) {
    const decision = decideSchedule(input.scheduledFor, settings.scheduling, settings.hours.timezone, now, Math.max(0, ...priced.lines.map(line => line.product.prepTimeMinutes ?? 0)));
    if (!decision.ok) problems.push({ code: decision.reason });
  }

  // Stock is spent per product, over every line of the cart.
  const needed = new Map<string, { quantity: Prisma.Decimal; available: Prisma.Decimal }>();
  for (const line of priced.lines) {
    if (!line.product.stockControlled) continue;
    const entry = needed.get(line.product.id) ?? { quantity: new Prisma.Decimal(0), available: line.product.stockQuantity };
    needed.set(line.product.id, { ...entry, quantity: entry.quantity.add(line.quantity) });
  }
  for (const [productId, entry] of needed) if (entry.quantity.gt(entry.available)) problems.push({ code: 'INSUFFICIENT_STOCK', productId });

  const subtotal = priced.subtotal;
  let discount = new Prisma.Decimal(0);
  let coupon: { code: string; type: string; value: string } | null = null;
  if (input.couponCode) {
    const found = await db.coupon.findFirst({ where: { tenantId, code: input.couponCode.trim().toUpperCase(), active: true } });
    const why = found ? couponProblem(found, subtotal, now) : 'NOT_FOUND';
    if (found && why === 'MIN_ORDER') problems.push({ code: 'COUPON_MIN_ORDER', minOrder: found.minOrder?.toNumber() });
    else if (!found || why) problems.push({ code: 'COUPON_UNAVAILABLE' });
    else { discount = computeDiscount(found, subtotal); coupon = { code: found.code, type: found.type, value: found.value.toFixed(2) }; }
  }
  const goods = subtotal.sub(discount);

  let method: { requireDocument: boolean } | null = null;
  if (input.paymentMethodId) {
    method = offeredInStore(await paymentOptions(db, tenantId), input.fulfillment).find(option => option.id === input.paymentMethodId) ?? null;
    if (!method) problems.push({ code: 'PAYMENT_METHOD_UNAVAILABLE' });
  }

  let baseFee = new Prisma.Decimal(0);
  let fee = new Prisma.Decimal(0);
  let free = false;
  let zone: { id: string; name: string; minOrder: string | null; estimatedMinutes: number | null } | null = null;
  if (channel === OrderChannel.DELIVERY) {
    const { deliveryFeeMode, singleFee, minDelivery, freeDeliveryMin } = fulfillment;
    if (input.deliveryZoneId) {
      const found = await db.deliveryZone.findFirst({ where: { id: input.deliveryZoneId, tenantId, active: true, OR: [{ unitId }, { unitId: null }] } });
      if (!found) problems.push({ code: 'DELIVERY_ZONE_UNAVAILABLE' });
      else {
        baseFee = found.fee; zone = { id: found.id, name: found.name, minOrder: found.minOrder ? found.minOrder.toFixed(2) : null, estimatedMinutes: found.estimatedMinutes };
        if (found.minOrder && goods.lt(found.minOrder)) problems.push({ code: 'BELOW_DELIVERY_MINIMUM', minOrder: found.minOrder.toNumber() });
      }
    } else if (deliveryFeeMode === 'SINGLE' || deliveryFeeMode === 'UNMAPPED') baseFee = new Prisma.Decimal(singleFee);
    else if (await db.deliveryZone.count({ where: { tenantId, active: true, OR: [{ unitId }, { unitId: null }] } }) > 0) problems.push({ code: 'DELIVERY_ZONE_REQUIRED' });
    if (minDelivery > 0 && goods.lt(minDelivery) && !problems.some(problem => problem.code === 'BELOW_DELIVERY_MINIMUM' && problem.minOrder === minDelivery)) problems.push({ code: 'BELOW_DELIVERY_MINIMUM', minOrder: minDelivery });
    free = freeDeliveryMin > 0 && baseFee.gt(0) && goods.gte(freeDeliveryMin);
    fee = free ? new Prisma.Decimal(0) : baseFee;
  }
  const remaining = channel === OrderChannel.DELIVERY && fulfillment.freeDeliveryMin > 0 && baseFee.gt(0) && !free ? Math.max(0, Math.round((fulfillment.freeDeliveryMin - goods.toNumber()) * 100) / 100) : null;

  return result({
    lines: priced.lines.map((line, index) => ({ index, productId: line.product.id, name: line.product.name, quantity: Number(line.quantity), unitPrice: money(line.unitPrice), total: money(line.total) })),
    subtotal: money(subtotal), discount: money(discount), coupon, baseDeliveryFee: money(baseFee), deliveryFee: money(fee), freeDelivery: free,
    total: money(goods.add(fee)), zone, documentRequired: method?.requireDocument ?? false, freeDeliveryRemaining: remaining,
  });
}
