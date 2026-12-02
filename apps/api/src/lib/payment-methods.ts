import { PaymentMethod, Prisma, PrismaClient } from '@prisma/client';
import { normalizePixKey } from './pix';

type Db = PrismaClient | Prisma.TransactionClient;

// The payment methods of the system, as every screen and channel must see them (cash register, PDV, virtual store, QR menu, WhatsApp): what the restaurant registered in
// "Formas de pagamento" — only the active ones — or the six usual methods while it never registered any.
export const DEFAULT_PAYMENT_METHODS: { name: string; equivalent: PaymentMethod; allowChange: boolean }[] = [
  { name: 'Dinheiro', equivalent: PaymentMethod.CASH, allowChange: true },
  { name: 'PIX', equivalent: PaymentMethod.PIX, allowChange: false },
  { name: 'Cartão de crédito', equivalent: PaymentMethod.CREDIT_CARD, allowChange: false },
  { name: 'Cartão de débito', equivalent: PaymentMethod.DEBIT_CARD, allowChange: false },
  { name: 'Vale', equivalent: PaymentMethod.VOUCHER, allowChange: false },
  { name: 'Outro', equivalent: PaymentMethod.OTHER, allowChange: false },
];

export type PaymentOption = {
  id: string; name: string; equivalent: PaymentMethod; allowChange: boolean; requireDocument: boolean;
  showLocal: boolean; showStore: boolean; showApp: boolean;
  // Digital menu: offered for delivery / for pickup, the message under its name, the Pix key (the order then shows a "copia e cola" code).
  storeDelivery: boolean; storePickup: boolean; storeNote: string; pixKey: string;
  sortOrder: number;
};
export type StoreFulfillment = 'DELIVERY' | 'TAKEAWAY';

export const defaultOptionId = (equivalent: PaymentMethod) => `default-${equivalent}`;

export async function paymentOptions(db: Db, tenantId: string): Promise<PaymentOption[]> {
  const rows = await db.paymentMethodConfig.findMany({ where: { tenantId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
  if (rows.length === 0) {
    return DEFAULT_PAYMENT_METHODS.map((method, index) => ({
      id: defaultOptionId(method.equivalent), name: method.name, equivalent: method.equivalent, allowChange: method.allowChange, requireDocument: false,
      showLocal: true, showStore: true, showApp: true, storeDelivery: true, storePickup: true, storeNote: '', pixKey: '', sortOrder: index,
    }));
  }
  return rows.filter(row => row.active).map(row => ({
    id: row.id, name: row.name, equivalent: row.equivalent, allowChange: row.allowChange, requireDocument: row.requireDocument,
    showLocal: row.showLocal, showStore: row.showStore, showApp: row.showApp, storeDelivery: row.storeDelivery, storePickup: row.storePickup,
    storeNote: row.storeNote ?? '', pixKey: row.pixKey ?? '', sortOrder: row.sortOrder,
  }));
}

// What the digital menu offers; with a way of receiving, only the methods the restaurant allows for it (a cash-only-at-pickup rule, for instance).
export const offeredInStore = (options: PaymentOption[], fulfillment?: StoreFulfillment) => options.filter(option => option.showStore && (fulfillment === undefined || (fulfillment === 'DELIVERY' ? option.storeDelivery : option.storePickup)));

// Pix with the restaurant's key: the customer can pay right after ordering, with a code that carries the value of the order.
export const paysOnline = (option: Pick<PaymentOption, 'equivalent' | 'pixKey'>) => option.equivalent === PaymentMethod.PIX && normalizePixKey(option.pixKey) !== null;

// The part of a method the customer reads in the digital menu. Never the Pix key itself: that only appears inside the code of an order.
export const storeView = (option: PaymentOption) => ({ id: option.id, name: option.name, equivalent: option.equivalent, allowChange: option.allowChange, requireDocument: option.requireDocument, note: option.storeNote, delivery: option.storeDelivery, pickup: option.storePickup, payOnline: paysOnline(option) });

// Why a method cannot be saved as configured (null = fine). A Pix key only makes sense on a method equivalent to PIX.
export function methodProblem(equivalent: PaymentMethod, pixKey: string | null | undefined): string | null {
  const key = (pixKey ?? '').trim();
  if (key === '') return null;
  if (equivalent !== PaymentMethod.PIX) return 'A chave Pix só vale para formas de pagamento equivalentes a PIX.';
  return normalizePixKey(key) === null ? 'Chave Pix inválida. Use CPF, CNPJ, e-mail, telefone com +55 e DDD ou chave aleatória.' : null;
}

// The name to keep on a payment received with one of the system's methods ("Pix", "Ticket Alimentação"). Only when the id is a current method of the same kind: a deleted,
// deactivated or mismatching id must never make a payment fail, so it just keeps the kind (`method`) and no name.
export async function methodLabelFor(db: Db, tenantId: string, equivalent: PaymentMethod, methodId?: string | null): Promise<string | null> {
  if (!methodId) return null;
  const option = (await paymentOptions(db, tenantId)).find(item => item.id === methodId);
  return option && option.equivalent === equivalent ? option.name : null;
}
