import type { StorePaymentMethod } from '../types-store';

// What the customer reads under a payment method in the digital menu. One rule for the checkout and for the preview in "Formas de pagamento", so they never differ.
export function methodHint(method: { equivalent: string; note?: string | null; payOnline?: boolean }, delivery: boolean): string {
  const note = method.note?.trim();
  if (note) return note;
  if (method.equivalent === 'PIX') return method.payOnline ? 'Pague com Pix: o código aparece ao confirmar o pedido' : `Pix ${delivery ? 'na entrega' : 'na retirada'}`;
  return `Pagamento ${delivery ? 'na entrega' : 'na retirada'}`;
}

// The methods the restaurant offers for this way of receiving (a method may be only for pickup, for instance).
export const offeredFor = (methods: StorePaymentMethod[], delivery: boolean) => methods.filter(method => (delivery ? method.delivery : method.pickup) !== false);
