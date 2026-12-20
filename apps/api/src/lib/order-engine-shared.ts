export const ORDER_INCLUDE = { 
  items: { include: { product: true, modifiers: true } },
  externalOrder: { select: { source: true, externalId: true } }
} as const;
