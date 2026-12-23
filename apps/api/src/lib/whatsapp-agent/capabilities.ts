// RM Inteligente: what the owner allows the seller to do. This file has no imports on purpose (settings.ts builds its schema from it).
// Switches that already existed (prices, coupons, orders, reservations...) keep their own setting and are NOT repeated here: one switch, one place.
export const CAPABILITY_DEFAULTS = {
  // catalog
  searchProducts: true, showDescriptions: true, showIngredients: true, showUnpriced: true, showPromotions: true,
  // cart and orders
  buildCart: true, personalize: true, consultOrders: true, cancelOrders: true,
  // delivery and pickup. `freeUnmappedDelivery` gives the delivery away when the neighborhood is not registered: the owner has to turn it on.
  quoteDelivery: true, takeDelivery: true, takePickup: true, freeUnmappedDelivery: false,
  // payment and customer
  listPayments: true, choosePayment: true, useCustomerRecord: true,
  // attendance
  useKnowledge: true, humanHandoff: true,
  // Fiscal documents of the seller's own orders, once the payment is confirmed: never automatic unless the owner asks.
  // Automatic NF-e (model 55) only runs when the customer record already holds CPF/CNPJ and full fiscal address (street, number, district, city, IBGE, UF, CEP).
  autoNfce: false, autoNfe: false,
} as const satisfies Record<string, boolean>;

export type CapabilityKey = keyof typeof CAPABILITY_DEFAULTS;
export type Capabilities = Record<CapabilityKey, boolean>;
export const CAPABILITY_KEYS = Object.keys(CAPABILITY_DEFAULTS) as CapabilityKey[];

type Switches = { allowOrders: boolean; capabilities?: Partial<Capabilities> };

export const allows = (agent: Switches, key: CapabilityKey): boolean => agent.capabilities?.[key] ?? CAPABILITY_DEFAULTS[key];

// What an order cannot do without. Fiscal emission is deliberately absent: an order never depends on it.
export function orderBlockers(agent: Switches): string[] {
  const missing: string[] = [];
  if (!agent.allowOrders) missing.push('criar pedido');
  if (!allows(agent, 'searchProducts')) missing.push('consultar produtos');
  if (!allows(agent, 'buildCart')) missing.push('montar carrinho');
  if (!allows(agent, 'takeDelivery') && !allows(agent, 'takePickup')) missing.push('registrar entrega ou retirada');
  if (!allows(agent, 'listPayments') || !allows(agent, 'choosePayment')) missing.push('consultar e registrar a forma de pagamento');
  return missing;
}
