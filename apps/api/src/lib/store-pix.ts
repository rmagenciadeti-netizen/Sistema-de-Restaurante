import type { Prisma, PrismaClient } from '@prisma/client';
import type { TrackingState } from './order-tracking';
import { pixForOrder } from './pix';
import type { TenantSettingsData } from './settings';

type Db = PrismaClient | Prisma.TransactionClient;

// What the customer needs to pay an order by Pix: the "copia e cola" code with the value of the order inside.
// Only an order whose payment method is Pix has it, and only when the restaurant has set its key. While the restaurant has not accepted the order the code is held back (the
// customer is told it will come); once the order has ended there is nothing left to pay.
export type OrderPix = { ready: false } | { ready: true; code: string; amount: number };
const OFFERED: TrackingState[] = ['RECEIVED', 'SCHEDULED', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY'];

export async function orderPix(
  db: Db, order: { id: string; tenantId: string; code: string; total: Prisma.Decimal }, state: TrackingState, settings: Pick<TenantSettingsData, 'store' | 'company'>, fallbackName: string,
): Promise<OrderPix | null> {
  if (!settings.store.pixKey) return null;
  if (state !== 'AWAITING_ACCEPTANCE' && !OFFERED.includes(state)) return null;
  // The way the customer chose to pay is kept with the order's details (the same record the restaurant reads on the order).
  const details = await db.auditLog.findFirst({ where: { tenantId: order.tenantId, action: 'STORE_ORDER_DETAILS', entityType: 'Order', entityId: order.id }, select: { metadata: true } });
  const payment = (details?.metadata as { payment?: { equivalent?: string } | null } | null)?.payment;
  if (payment?.equivalent !== 'PIX') return null;
  if (state === 'AWAITING_ACCEPTANCE') return { ready: false };
  const charge = pixForOrder({ pixKey: settings.store.pixKey, merchantName: settings.company.tradeName || fallbackName, city: settings.company.city, total: order.total.toNumber(), orderCode: order.code });
  return charge ? { ready: true, ...charge } : null;
}
