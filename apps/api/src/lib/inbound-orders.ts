import { OrderChannel, Prisma, PrismaClient } from '@prisma/client';
import { createOrder } from './order-engine';
import { moneySchema, positiveQuantitySchema } from './money';
import { serializable } from './serializable';
import { z } from 'zod';

// Shared creation of marketplace inbound orders. The HTTP route (POST /inbound/:provider/orders) and the iFood
// polling worker use exactly this behaviour: schema validation, idempotency by externalId, items mapped by
// Product.code at OUR prices, delivery job creation and webhook logs — never duplicated anywhere else.
const inboundSchema = z.object({
  externalId: z.string().min(1).max(100),
  customer: z.object({ name: z.string().min(1).max(160), phone: z.string().max(30).optional() }),
  address: z.string().max(500).optional(),
  deliveryFee: moneySchema.optional(),
  items: z.array(z.object({ code: z.string().min(1).max(50), quantity: positiveQuantitySchema(999), notes: z.string().max(500).optional() })).min(1).max(100),
});

// Maps a raw iFood order payload (order details or webhook body) into the inbound schema shape. The polling
// worker and the HTTP route share this mapping, so both behave identically.
export function mapIfoodOrderPayload(payload: Record<string, any>): unknown {
  return {
    externalId: payload.id || payload.displayId,
    customer: { name: payload.customer?.name || 'Cliente iFood', phone: payload.customer?.phone?.number },
    address: payload.delivery?.deliveryAddress?.formattedAddress || 'Retirada no Balcão',
    deliveryFee: payload.total?.deliveryFee || 0,
    items: payload.items?.map((item: any) => ({ code: item.externalCode || item.name, quantity: item.quantity, notes: item.observations })),
  };
}

type DbClient = PrismaClient;

export type InboundInput = { integrationId: string; tenantId: string; unitId: string; source: string; payload: unknown; rawPayload: unknown; startedAt: number };
export type InboundOutcome =
  | { kind: 'invalid'; status: 400; body: unknown }
  | { kind: 'unknown-products'; status: 422; body: unknown }
  | { kind: 'duplicate'; status: 200; body: { orderId: string; duplicate: true } }
  | { kind: 'created'; status: 201; body: { orderId: string; code: string; total: unknown } };

export async function createInboundMarketplaceOrder(db: DbClient, input: InboundInput): Promise<InboundOutcome> {
  const { integrationId, tenantId, unitId, source, payload, rawPayload, startedAt } = input;
  const parsed = inboundSchema.safeParse(payload);
  if (!parsed.success) {
    const errorRes = { message: 'Validation failed', errors: parsed.error.flatten() };
    await db.webhookLog.create({ data: { tenantId, integrationId, source, event: 'order.inbound.error', payload: rawPayload as Prisma.InputJsonObject, response: errorRes as object, status: 400, duration: Date.now() - startedAt } });
    return { kind: 'invalid', status: 400, body: errorRes };
  }

  const duplicate = await db.externalOrder.findUnique({ where: { tenantId_source_externalId: { tenantId, source, externalId: parsed.data.externalId } } });
  if (duplicate) return { kind: 'duplicate', status: 200, body: { orderId: duplicate.orderId, duplicate: true } };

  const codes = [...new Set(parsed.data.items.map(item => item.code))];
  const products = await db.product.findMany({ where: { tenantId, active: true, code: { in: codes }, OR: [{ unitId }, { unitId: null }] }, select: { id: true, code: true } });
  const byCode = new Map(products.map(product => [product.code, product.id]));
  const unknown = codes.filter(code => !byCode.has(code));
  if (unknown.length > 0) {
    const errorRes = { message: 'Unknown product codes', codes: unknown };
    await db.webhookLog.create({ data: { tenantId, integrationId, source, event: 'order.inbound.unknown_products', payload: rawPayload as Prisma.InputJsonObject, response: errorRes as object, status: 422, duration: Date.now() - startedAt } });
    return { kind: 'unknown-products', status: 422, body: errorRes };
  }

  try {
    const order = await serializable(db, async tx => {
      const created = await createOrder(tx, {
        tenantId, unitId, channel: OrderChannel.DELIVERY, notifyCustomer: false,
        customer: { name: parsed.data.customer.name, phone: parsed.data.customer.phone, untrusted: true },
        deliveryFeeOverride: new Prisma.Decimal(parsed.data.deliveryFee ?? 0),
        items: parsed.data.items.map(item => ({ productId: byCode.get(item.code)!, quantity: item.quantity, notes: item.notes })),
      });
      await tx.externalOrder.create({ data: { tenantId, source, externalId: parsed.data.externalId, orderId: created.id, payload: rawPayload as Prisma.InputJsonObject } });
      await tx.deliveryJob.create({ data: { tenantId, unitId, orderId: created.id, address: parsed.data.address, provider: source, externalRef: parsed.data.externalId } });
      return created;
    });
    const successRes = { orderId: order.id, code: order.code, total: order.total };
    await db.webhookLog.create({ data: { tenantId, integrationId, source, event: 'order.inbound.success', payload: rawPayload as Prisma.InputJsonObject, response: successRes as object, status: 201, duration: Date.now() - startedAt } });
    return { kind: 'created', status: 201, body: successRes };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const raced = await db.externalOrder.findUnique({ where: { tenantId_source_externalId: { tenantId, source, externalId: parsed.data.externalId } } });
      if (raced) return { kind: 'duplicate', status: 200, body: { orderId: raced.orderId, duplicate: true } };
    }
    throw error;
  }
}