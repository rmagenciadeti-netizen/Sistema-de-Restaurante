import { OrderStatus, Prisma, PrintJobStatus } from '@prisma/client';
import { reverseOrderInventory, reverseOrderProductStock } from './order-inventory';
import { earnForOrder, reverseForOrder } from './loyalty';
import { loadSettings } from './settings';
import { enqueueOrderNotice, type OrderNoticeKey } from './whatsapp-order-notice';
import { notifyMarketplaceStatus } from './marketplace-rm-connect';
import { notifyCourierDispatch } from './wa-comunicacao';
import { publishOrderChange } from './courier-live';

type OrderForEffects = {
  id: string;
  tenantId: string;
  code: string;
  number?: number | null;
  total: Prisma.Decimal;
  customerId: string | null;
  couponId?: string | null;
  customer?: { phone: string; name: string } | null;
};

// The step of the order that tells the customer something (out for delivery has its own trigger, in the delivery routes; "received" is sent when the order is created).
const STATUS_NOTICE: Partial<Record<OrderStatus, OrderNoticeKey>> = { [OrderStatus.PREPARING]: 'order_preparing', [OrderStatus.READY]: 'order_ready', [OrderStatus.COMPLETED]: 'order_completed', [OrderStatus.CANCELLED]: 'order_cancelled' };

// Cross-module reactions to order status changes, executed in the same transaction as the status update.
// `actorUserId` null = a system action (for example the WhatsApp attendant); undefined = the caller does not touch stock.
export async function applyStatusSideEffects(tx: Prisma.TransactionClient, order: OrderForEffects, status: OrderStatus, actorUserId?: string | null, options: { notifyCustomer?: boolean } = {}) {
  const notice = STATUS_NOTICE[status];
  if (notice && order.customer && options.notifyCustomer !== false) await enqueueOrderNotice(tx, notice, order);
  if (status === OrderStatus.COMPLETED && order.customerId) {
    const config = (await loadSettings(tx, order.tenantId)).loyalty;
    await earnForOrder(tx, { id: order.id, tenantId: order.tenantId, customerId: order.customerId, total: order.total }, config);
  }
  if (status === OrderStatus.CANCELLED) {
    const job = await tx.deliveryJob.findFirst({ where: { orderId: order.id, tenantId: order.tenantId }, select: { courierPhone: true, address: true } });
    if (job?.courierPhone) await notifyCourierDispatch(order, job.courierPhone, job.address, 'CANCELLED', tx);
    await tx.deliveryJob.updateMany({ where: { orderId: order.id, tenantId: order.tenantId, status: { not: 'DELIVERED' } }, data: { status: 'CANCELLED' } });
    if (order.customerId) await reverseForOrder(tx, { id: order.id, tenantId: order.tenantId, customerId: order.customerId });
    if (actorUserId !== undefined) {
      await reverseOrderInventory(tx, order, actorUserId);
      await reverseOrderProductStock(tx, order, actorUserId);
    }
    if (order.couponId) await tx.coupon.updateMany({ where: { id: order.couponId, tenantId: order.tenantId, usedCount: { gt: 0 } }, data: { usedCount: { decrement: 1 } } });
    await tx.printJob.updateMany({ where: { orderId: order.id, tenantId: order.tenantId, status: PrintJobStatus.PENDING }, data: { status: PrintJobStatus.CANCELLED } });
    await tx.financialEntry.updateMany({ where: { orderId: order.id, tenantId: order.tenantId, status: 'OPEN' }, data: { status: 'CANCELLED' } });
  }
  // Marketplace bidirectional status update (RM Connect scope)
  await notifyMarketplaceStatus(tx, order.id, status);
  // Live board, couriers and customer tracking page hear about every status change (including cancellation) as it happens.
  const job = await tx.deliveryJob.findFirst({ where: { orderId: order.id, tenantId: order.tenantId }, select: { id: true, trackingToken: true, unitId: true } });
  publishOrderChange({
    tenantId: order.tenantId, unitId: job?.unitId ?? null, type: status === OrderStatus.CANCELLED ? 'order-cancelled' : 'order-status',
    orderId: order.id, orderCode: order.code, status, jobId: job?.id ?? null, trackingToken: job?.trackingToken ?? null, total: Number(order.total),
  });
}
