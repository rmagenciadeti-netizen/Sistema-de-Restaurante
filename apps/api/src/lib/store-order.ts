import { OrderChannel, Prisma, PrismaClient, ProductStockOrigin } from '@prisma/client';
import { createHash } from 'node:crypto';
import { serializable } from './serializable';
import { createOrder, OrderEngineError, type NewOrderInput } from './order-engine';
import { OrderInventoryError } from './order-inventory';
import { ORDER_INCLUDE } from './order-engine-shared';
import { isProductAvailableOnChannel, recordInsufficientStockAttempt, type DistributionChannel } from './product-stock';
import { loadSettings } from './settings';
import { isStoreOpen } from './scheduling';
import { enqueueOrderNotice } from './whatsapp-order-notice';
import { offeredInStore, paymentOptions } from './payment-methods';
import { validCnpj, validCpf } from './migration/normalize';
import { publishOrderChange } from './courier-live';

// A rule of the virtual store refused the order. `code` is the public message the store has always returned.
export class StoreOrderError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

// CPF or CNPJ typed by the customer ("CPF na nota"): only valid check digits are kept, as digits.
export function normalizeCustomerDocument(raw: string | undefined | null): string | null {
  const digits = (raw ?? '').replace(/\D/g, '');
  return validCpf(digits) || validCnpj(digits) ? digits : null;
}

// The customer's retry key is only meaningful together with their phone, and is never stored as sent: nobody can read another customer's order by guessing a key.
export const storeRequestKey = (phone: string, key: string) => `web-${createHash('sha256').update(`${phone.replace(/\D/g, '')}:${key}`).digest('hex').slice(0, 40)}`;

export type StoreOrderInput = {
  tenantId: string; unitId: string;
  fulfillment: 'DELIVERY' | 'TAKEAWAY';
  customer: { name: string; phone: string; document?: string };
  address?: string; deliveryZoneId?: string; couponCode?: string; scheduledFor?: Date; notes?: string;
  paymentMethodId?: string; changeFor?: number; adultConfirmed?: boolean;
  items: NewOrderInput['items'];
  // Origin of the order (audit and delivery panel), idempotency key and whether the generic "order received" message is sent.
  origin?: { provider: string; label?: string; clientRequestId?: string; notifyCustomer?: boolean;
    // Set only by the backend when the owner allowed free delivery to neighborhoods that are not registered: the order goes without a zone and the gap is audited.
    unmappedNeighborhood?: string };
};

// The one place where a customer-made (not staff-made) delivery/takeaway order is validated and created: the public store and the WhatsApp attendant both use it,
// so opening hours, delivery rules, minimums, payment methods and stock are decided identically for every self-service channel.
export async function placeStoreOrder(db: PrismaClient, input: StoreOrderInput) {
  const { tenantId, unitId } = input;
  const now = new Date();
  const settings = await loadSettings(db, tenantId);
  const requestKey = input.origin?.clientRequestId;
  if (requestKey) {
    // A retried request (double tap, flaky network) gets the order that was already created instead of a second one.
    const existing = await db.order.findFirst({ where: { tenantId, clientRequestId: requestKey }, include: ORDER_INCLUDE });
    if (existing) return { ...existing, autoAccept: settings.store.autoAccept, duplicate: true as const };
  }
  if (settings.store.minorControl && input.adultConfirmed !== true) throw new StoreOrderError(400, 'AGE_CONFIRMATION_REQUIRED');
  const channel = input.fulfillment === 'DELIVERY' ? OrderChannel.DELIVERY : OrderChannel.TAKEAWAY;
  if ((channel === OrderChannel.DELIVERY && !settings.fulfillment.allowDelivery) || (channel === OrderChannel.TAKEAWAY && !settings.fulfillment.allowPickup)) throw new StoreOrderError(400, 'FULFILLMENT_NOT_ALLOWED');
  if (!input.scheduledFor && !settings.store.allowBuyWhenClosed && !isStoreOpen(settings.hours, now)) throw new StoreOrderError(409, 'STORE_CLOSED');
  if (channel === OrderChannel.DELIVERY && !input.address) throw new StoreOrderError(400, 'ADDRESS_REQUIRED');
  if (channel === OrderChannel.TAKEAWAY && input.deliveryZoneId) throw new StoreOrderError(400, 'DELIVERY_ZONE_ONLY_FOR_DELIVERY');
  const document = input.customer.document ? normalizeCustomerDocument(input.customer.document) : null;
  if (input.customer.document && !document) throw new StoreOrderError(400, 'INVALID_DOCUMENT');
  const distributionChannel: DistributionChannel = input.origin?.provider === 'WHATSAPP' ? 'WHATSAPP_AI' : 'VIRTUAL_STORE';
  const stockOrigin: ProductStockOrigin = distributionChannel === 'WHATSAPP_AI' ? ProductStockOrigin.WHATSAPP_AI : ProductStockOrigin.VIRTUAL_STORE;
  // Independent per-channel distribution gate: Loja Virtual checks availableVirtualStore, RM Vendedor IA checks availableWhatsappAi.
  const requestedIds = [...new Set(input.items.map(item => item.productId))];
  const channelProducts = await db.product.findMany({
    where: { tenantId, id: { in: requestedIds } },
    select: { id: true, availableDigitalMenu: true, availableVirtualStore: true, availableWhatsappAi: true, availablePosTerminal: true, localOnly: true, isComponent: true },
  });
  if (channelProducts.length !== requestedIds.length || channelProducts.some(product => !isProductAvailableOnChannel(product, distributionChannel))) {
    throw new StoreOrderError(400, 'PRODUCTS_UNAVAILABLE');
  }

  let deliveryFeeOverride: Prisma.Decimal | undefined;
  if (channel === OrderChannel.DELIVERY && !input.deliveryZoneId) {
    const { deliveryFeeMode, singleFee } = settings.fulfillment;
    if (deliveryFeeMode === 'SINGLE' || deliveryFeeMode === 'UNMAPPED') deliveryFeeOverride = new Prisma.Decimal(singleFee);
    else if (input.origin?.unmappedNeighborhood) deliveryFeeOverride = new Prisma.Decimal(0);
    else if (await db.deliveryZone.count({ where: { tenantId, active: true, OR: [{ unitId }, { unitId: null }] } }) > 0) throw new StoreOrderError(400, 'DELIVERY_ZONE_REQUIRED');
  }
  // The method is one of the system's payment methods, as offered by the digital menu for this way of receiving (same list the customer saw).
  const method = input.paymentMethodId ? offeredInStore(await paymentOptions(db, tenantId), input.fulfillment).find(option => option.id === input.paymentMethodId) ?? null : null;
  if (input.paymentMethodId && !method) throw new StoreOrderError(400, 'PAYMENT_METHOD_UNAVAILABLE');
  if (method?.requireDocument && !document) throw new StoreOrderError(400, 'DOCUMENT_REQUIRED');

  // Free text has no field on Order, so the customer's remark travels on the first item (visible to the kitchen).
  const items = input.items.map((item, index) => (index === 0 && input.notes ? { ...item, notes: [item.notes, `Obs.: ${input.notes}`].filter(Boolean).join(' | ').slice(0, 500) } : item));
  const { minDelivery, freeDeliveryMin } = settings.fulfillment;
  const origin = input.origin ?? { provider: 'LOJA_VIRTUAL' };
  // Without automatic acceptance every online order waits for the staff (like the QR menu with confirmation); scheduled orders already wait for their own release.
  const holdForConfirmation = !settings.store.autoAccept && !input.scheduledFor;
  try {
    const placed = await serializable(db, async tx => {
      const created = await createOrder(tx, {
        tenantId, unitId, channel, items, couponCode: input.couponCode, deliveryZoneId: input.deliveryZoneId, deliveryFeeOverride,
        customer: { name: input.customer.name, phone: input.customer.phone, ...(document ? { document } : {}), untrusted: true }, scheduledFor: input.scheduledFor,
        ...(holdForConfirmation ? { holdForConfirmation: 'STORE_CONFIRMATION' as const } : {}),
        // "Order received" is sent below, once the order is final (delivery job with its address, free-delivery adjustment): the message must carry the real total.
        notifyCustomer: false,
        distributionChannel, stockOrigin,
        ...(requestKey ? { clientRequestId: requestKey } : {}),
      });
      let { total, deliveryFee } = created;
      if (channel === OrderChannel.DELIVERY) {
        const goods = created.subtotal.sub(created.discount);
        if (minDelivery > 0 && goods.lt(minDelivery)) throw new OrderEngineError('BELOW_DELIVERY_MINIMUM');
        if (freeDeliveryMin > 0 && deliveryFee.gt(0) && goods.gte(freeDeliveryMin)) {
          total = total.sub(deliveryFee); deliveryFee = new Prisma.Decimal(0);
          await tx.order.update({ where: { id: created.id }, data: { deliveryFee, total } });
        }
        await tx.deliveryJob.create({ data: { tenantId, unitId, orderId: created.id, address: input.address, provider: origin.provider } });
      }
      // The change the customer asked for must cover the amount to be paid in cash.
      if (method?.allowChange && method.equivalent === 'CASH' && input.changeFor !== undefined && new Prisma.Decimal(input.changeFor).lt(total)) throw new StoreOrderError(400, 'CHANGE_BELOW_TOTAL');
      // How the customer will pay stays with the order, so the cashier, the courier and the order screens know what to collect (the payment itself is registered when the money arrives).
      if (method) await tx.order.update({ where: { id: created.id }, data: { paymentMethodId: method.id, paymentLabel: method.name, paymentEquivalent: method.equivalent, paymentChangeFor: method.allowChange && method.equivalent === 'CASH' && input.changeFor !== undefined ? new Prisma.Decimal(input.changeFor) : null } });
      await tx.auditLog.create({
        data: {
          tenantId, action: 'STORE_ORDER_DETAILS', entityType: 'Order', entityId: created.id,
          metadata: { fulfillment: input.fulfillment, address: input.address ?? null, notes: input.notes ?? null, document, payment: method ? { name: method.name, equivalent: method.equivalent, changeFor: input.changeFor ?? null } : null, autoAccept: settings.store.autoAccept, held: holdForConfirmation, adultConfirmed: settings.store.minorControl ? input.adultConfirmed === true : null, ...(origin.label ? { origin: origin.label } : {}), ...(origin.unmappedNeighborhood ? { unmappedNeighborhood: origin.unmappedNeighborhood, deliveryFeeRule: 'FREE_UNMAPPED' } : {}) },
        },
      });
      await enqueueOrderNotice(tx, 'order_received', created, { notifyCustomer: origin.notifyCustomer !== false });
      return { ...created, total, deliveryFee, autoAccept: settings.store.autoAccept, duplicate: false as const };
    });
    if (!placed.duplicate) {
      const job = await db.deliveryJob.findFirst({ where: { orderId: placed.id, tenantId }, select: { id: true, trackingToken: true } });
      publishOrderChange({ tenantId, unitId: placed.unitId ?? unitId ?? null, type: 'order-created', orderId: placed.id, orderCode: placed.code, status: placed.status, jobId: job?.id ?? null, trackingToken: job?.trackingToken ?? null, total: Number(placed.total) });
    }
    return placed;
  } catch (error) {
    if (error instanceof OrderInventoryError && error.reason === 'INSUFFICIENT_STOCK') {
      await recordInsufficientStockAttempt(db, { tenantId, channel: distributionChannel, ...error.detail });
    }
    // Two retries of the same request racing each other: the loser gets the order the winner created.
    if (requestKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const existing = await db.order.findFirst({ where: { tenantId, clientRequestId: requestKey }, include: ORDER_INCLUDE });
      if (existing) return { ...existing, autoAccept: settings.store.autoAccept, duplicate: true as const };
    }
    throw error;
  }
}
