import { PaymentMethod, Prisma, PrismaClient } from '@prisma/client';
import type { TrackingState } from './order-tracking';
import { normalizePixKey, pixForOrder } from './pix';

type Db = PrismaClient | Prisma.TransactionClient;

// What the customer follows about the money of an online order, built from the system's own records: the method chosen at checkout (kept on the order), the payments the cash
// flow has confirmed, and — for Pix with the restaurant's key — the "copia e cola" code.
export type TrackedPayment = { label: string | null; equivalent: PaymentMethod | null; changeFor: number | null; status: 'PENDING' | 'PARTIAL' | 'PAID'; paid: number; remaining: number };
export type OrderPix = { ready: false } | { ready: true; code: string; amount: number };

type PaidOrder = {
  id: string; tenantId: string; code: string; total: Prisma.Decimal;
  paymentMethodId: string | null; paymentLabel: string | null; paymentEquivalent: PaymentMethod | null; paymentChangeFor: Prisma.Decimal | null;
  payments: { amount: Prisma.Decimal }[];
};

// While the order waits for the restaurant to accept it the code is held back (the customer is told it will come); once the order has ended there is nothing left to pay.
const PIX_STATES: TrackingState[] = ['RECEIVED', 'SCHEDULED', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY'];

export async function orderPayment(db: Db, order: PaidOrder, state: TrackingState, merchant: { name: string; city: string }): Promise<{ payment: TrackedPayment | null; pix: OrderPix | null }> {
  const paid = order.payments.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
  const remaining = Prisma.Decimal.max(order.total.sub(paid), 0);
  if (!order.paymentLabel && paid.isZero()) return { payment: null, pix: null };
  const payment: TrackedPayment = {
    label: order.paymentLabel, equivalent: order.paymentEquivalent, changeFor: order.paymentChangeFor ? order.paymentChangeFor.toNumber() : null,
    status: remaining.isZero() ? 'PAID' : paid.gt(0) ? 'PARTIAL' : 'PENDING', paid: paid.toNumber(), remaining: remaining.toNumber(),
  };
  if (order.paymentEquivalent !== PaymentMethod.PIX || !order.paymentMethodId || remaining.isZero() || (state !== 'AWAITING_ACCEPTANCE' && !PIX_STATES.includes(state))) return { payment, pix: null };
  // The key belongs to the payment method the customer chose, as the restaurant configured it in "Formas de pagamento".
  const method = await db.paymentMethodConfig.findFirst({ where: { id: order.paymentMethodId, tenantId: order.tenantId }, select: { pixKey: true } });
  if (!method?.pixKey || !normalizePixKey(method.pixKey)) return { payment, pix: null };
  if (state === 'AWAITING_ACCEPTANCE') return { payment, pix: { ready: false } };
  const charge = pixForOrder({ pixKey: method.pixKey, merchantName: merchant.name, city: merchant.city, total: remaining.toNumber(), orderCode: order.code });
  return { payment, pix: charge ? { ready: true, ...charge } : null };
}
