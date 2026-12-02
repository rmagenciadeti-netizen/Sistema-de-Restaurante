import { methodLabels, type OpsPayment, type PaymentMethodOption } from './types-ops';

// How the system's screens name and use the payments, from the records of the system itself.

// A registered payment: the name of the method the restaurant configured (kept on the payment), or its accounting kind.
export const paymentName = (payment: Pick<OpsPayment, 'method' | 'methodLabel'>) => payment.methodLabel || methodLabels[payment.method] || payment.method;

type Chosen = { paymentLabel?: string | null; paymentChangeFor?: string | number | null };

// "Dinheiro · troco para R$ 100,00": how the customer chose to pay when ordering online, so the cashier and the courier know what to collect. Null for orders made at the counter.
export function chosenPayment(order: Chosen, money: (value: number | string) => string): string | null {
  if (!order.paymentLabel) return null;
  const change = Number(order.paymentChangeFor ?? 0);
  return change > 0 ? `${order.paymentLabel} · troco para ${money(change)}` : order.paymentLabel;
}

// What is still to be received on an online order and how the customer said they would pay (null when the order is already paid or was made at the counter).
export function collectionNote(order: Chosen & { total: string | number; payments?: Array<{ amount: string | number }> }, money: (value: number | string) => string): string | null {
  const chosen = chosenPayment(order, money);
  if (!chosen) return null;
  const total = Number(order.total);
  const paid = (order.payments ?? []).reduce((sum, payment) => sum + Number(payment.amount), 0);
  if (total > 0 && paid >= total) return null;
  return paid > 0 ? `${chosen} · já pago ${money(paid)}` : chosen;
}

// The methods the cash register and the payment edit offer: the system's list for local service (a method hidden from the counter is not a choice there).
export const localMethods = (options: PaymentMethodOption[]) => options.filter(option => option.showLocal !== false);

// The method of the list that is what the customer chose (by id, then by name and kind, as a method may have been recreated); null when it is gone or the order was made at the counter.
export function methodChosenBy(order: { paymentMethodId?: string | null; paymentLabel?: string | null; paymentEquivalent?: string | null }, options: PaymentMethodOption[]): PaymentMethodOption | null {
  if (!order.paymentLabel && !order.paymentMethodId) return null;
  return options.find(option => option.id === order.paymentMethodId)
    ?? options.find(option => option.name === order.paymentLabel && option.equivalent === order.paymentEquivalent)
    ?? null;
}

// The list shown when a payment is edited: the system's methods plus, if the payment was made with one that no longer exists, its own name, so editing never loses what was recorded.
export function editableMethods(options: PaymentMethodOption[], payment: Pick<OpsPayment, 'method' | 'methodLabel'>): PaymentMethodOption[] {
  const list = localMethods(options);
  const current = list.find(option => option.name === payment.methodLabel && option.equivalent === payment.method) ?? list.find(option => !payment.methodLabel && option.equivalent === payment.method);
  if (current) return list;
  return [{ id: `kept-${payment.method}-${payment.methodLabel ?? ''}`, name: paymentName(payment), equivalent: payment.method as PaymentMethodOption['equivalent'], allowChange: false }, ...list];
}

// The option that stands for a recorded payment in that list (to preselect it).
export function currentOption(options: PaymentMethodOption[], payment: Pick<OpsPayment, 'method' | 'methodLabel'>): PaymentMethodOption | undefined {
  return options.find(option => option.name === payment.methodLabel && option.equivalent === payment.method) ?? options.find(option => !payment.methodLabel && option.equivalent === payment.method);
}
