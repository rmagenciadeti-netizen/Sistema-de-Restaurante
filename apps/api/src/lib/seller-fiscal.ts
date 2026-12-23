import { FiscalKind, OrderStatus, Prisma } from '@prisma/client';
import { emitForOrder } from './fiscal-service';
import { prisma } from './prisma';
import { loadSettings } from './settings';
import { allows } from './whatsapp-agent/capabilities';

export type SellerFiscalResult = { action: 'NONE' | 'NOT_FULLY_PAID' | 'EMITTED' | 'FAILED'; message?: string };

// NFC-e of an order made by the WhatsApp seller, when the owner allowed it. Runs after a payment is confirmed, because the document must state what was really
// paid. The order never depends on it: a refusal is audited and the staff can still issue the document by hand. One order never gets two documents of a kind.
export async function emitForSellerOrder(tenantId: string, orderId: string | null | undefined, userId: string | null = null): Promise<SellerFiscalResult> {
  if (!orderId) return { action: 'NONE' };
  const order = await prisma.order.findFirst({ where: { id: orderId, tenantId, clientRequestId: { startsWith: 'wa-' } }, select: { id: true, status: true, total: true, deliveryFee: true, serviceFee: true, couvertFee: true, fiscalMode: true, payments: { where: { status: 'CONFIRMED' }, select: { amount: true } } } });
  if (!order || order.status === OrderStatus.CANCELLED || order.fiscalMode) return { action: 'NONE' };
  if (!allows((await loadSettings(prisma, tenantId)).whatsapp.agent, 'autoNfce')) return { action: 'NONE' };
  const paid = order.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
  if (paid.lt(order.total)) return { action: 'NOT_FULLY_PAID' };
  const fees = Number(order.deliveryFee.add(order.serviceFee).add(order.couvertFee));
  const result = await emitForOrder({ tenantId, userId, unitId: null }, order.id, { kind: FiscalKind.NFCE, ...(fees > 0 ? { otherExpenses: fees } : {}) });
  if (result.status === 201 || result.status === 202) return { action: 'EMITTED' };
  if (result.status === 409) return { action: 'NONE' };
  const message = (result.body as { message?: string; error?: string }).message ?? (result.body as { error?: string }).error ?? `HTTP ${result.status}`;
  await prisma.auditLog.create({ data: { tenantId, actorUserId: userId, action: 'SELLER_NFCE_FAILED', entityType: 'Order', entityId: order.id, metadata: { message: message.slice(0, 300) } } });
  return { action: 'FAILED', message };
}

// For the payment routes: the answer to the cashier or to the payment provider never waits for, nor fails because of, the fiscal document.
export const emitForSellerOrderLater = (tenantId: string, orderId: string | null | undefined, userId: string | null = null): void => {
  void emitForSellerOrder(tenantId, orderId, userId).catch(error => console.error('[fiscal] NFC-e automática do vendedor falhou:', error instanceof Error ? error.message : error));
};
