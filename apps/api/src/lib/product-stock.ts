import { OrderChannel, Prisma, ProductStockMovementType, ProductStockOrigin, type PrismaClient } from '@prisma/client';

// Single central product-stock & multichannel distribution engine (Escopo Mestre Multicanal).
// Every channel (Cardápio Digital, Loja Virtual, RM Vendedor IA, POS Maquininha) reads the SAME Product row,
// shares ONE central stockQuantity, and routes every debit, credit, adjustment, cancellation and return through here.

export type DistributionChannel = 'DIGITAL_MENU' | 'VIRTUAL_STORE' | 'WHATSAPP_AI' | 'POS_TERMINAL';

export const DISTRIBUTION_CHANNEL_LABELS: Record<DistributionChannel, string> = {
  DIGITAL_MENU: 'Cardápio Digital',
  VIRTUAL_STORE: 'Loja Virtual',
  WHATSAPP_AI: 'RM Vendedor IA',
  POS_TERMINAL: 'POS Maquininha',
};

export const STOCK_ORIGIN_LABELS: Record<ProductStockOrigin, string> = {
  DIGITAL_MENU: 'Cardápio Digital',
  VIRTUAL_STORE: 'Loja Virtual',
  WHATSAPP_AI: 'RM Vendedor IA',
  POS_TERMINAL: 'POS Maquininha',
  MANUAL_ENTRY: 'Entrada manual',
  MANUAL_EXIT: 'Saída manual',
  MANUAL_ADJUSTMENT: 'Ajuste manual',
  CANCELLATION: 'Cancelamento',
  RETURN: 'Devolução',
  ORDER_EDIT: 'Edição de pedido',
  OTHER: 'Outro',
};

export type ProductDistributionFlags = {
  availableDigitalMenu: boolean;
  availableVirtualStore: boolean;
  availableWhatsappAi: boolean;
  availablePosTerminal: boolean;
  localOnly?: boolean;
  isComponent?: boolean;
};

export function channelWhere(channel: DistributionChannel): Prisma.ProductWhereInput {
  switch (channel) {
    case 'DIGITAL_MENU':
      return { availableDigitalMenu: true, isComponent: false };
    case 'VIRTUAL_STORE':
      return { availableVirtualStore: true, localOnly: false, isComponent: false };
    case 'WHATSAPP_AI':
      return { availableWhatsappAi: true, localOnly: false, isComponent: false };
    case 'POS_TERMINAL':
      return { availablePosTerminal: true };
  }
}

export function isProductAvailableOnChannel(product: ProductDistributionFlags, channel: DistributionChannel): boolean {
  switch (channel) {
    case 'DIGITAL_MENU':
      return product.availableDigitalMenu && !product.isComponent;
    case 'VIRTUAL_STORE':
      return product.availableVirtualStore && !product.localOnly && !product.isComponent;
    case 'WHATSAPP_AI':
      return product.availableWhatsappAi && !product.localOnly && !product.isComponent;
    case 'POS_TERMINAL':
      return product.availablePosTerminal;
  }
}

export function originForChannel(channel: DistributionChannel | OrderChannel): ProductStockOrigin {
  switch (channel) {
    case 'DIGITAL_MENU':
    case OrderChannel.TABLE:
      return ProductStockOrigin.DIGITAL_MENU;
    case 'VIRTUAL_STORE':
    case OrderChannel.DELIVERY:
    case OrderChannel.TAKEAWAY:
      return ProductStockOrigin.VIRTUAL_STORE;
    case 'WHATSAPP_AI':
    case OrderChannel.WHATSAPP:
      return ProductStockOrigin.WHATSAPP_AI;
    case 'POS_TERMINAL':
    case OrderChannel.POS:
      return ProductStockOrigin.POS_TERMINAL;
    default:
      return ProductStockOrigin.OTHER;
  }
}

export function distributionChannelForOrder(channel: OrderChannel, explicit?: DistributionChannel): DistributionChannel {
  if (explicit) return explicit;
  if (channel === OrderChannel.TABLE) return 'DIGITAL_MENU';
  if (channel === OrderChannel.WHATSAPP) return 'WHATSAPP_AI';
  if (channel === OrderChannel.POS) return 'POS_TERMINAL';
  return 'VIRTUAL_STORE';
}

export type StockAlertState = { available: boolean; zeroed: boolean; belowMin: boolean; quantity: number; minimum: number | null };

export function evaluateStockState(stockControlled: boolean, stockQuantity: Prisma.Decimal | number, stockMin: Prisma.Decimal | number | null): StockAlertState {
  const qty = Number(stockQuantity);
  const min = stockMin === null || stockMin === undefined ? null : Number(stockMin);
  if (!stockControlled) return { available: true, zeroed: false, belowMin: false, quantity: qty, minimum: min };
  return { available: qty > 0, zeroed: qty <= 0, belowMin: qty > 0 && min !== null && qty <= min, quantity: qty, minimum: min };
}

async function emitStockNotification(
  db: Prisma.TransactionClient | PrismaClient,
  input: { tenantId: string; ruleKey: string; dedupeKey: string; severity: 'INFO' | 'WARNING' | 'CRITICAL'; title: string; body: string; href: string },
) {
  try {
    await db.notification.upsert({
      where: { tenantId_dedupeKey: { tenantId: input.tenantId, dedupeKey: input.dedupeKey } },
      create: input,
      update: { title: input.title, body: input.body, severity: input.severity, readAt: null },
    });
  } catch {
    // Non-critical: notification persistence must never abort a valid stock operation.
  }
}

export async function recordStockAlertsAfterChange(
  tx: Prisma.TransactionClient,
  product: { id: string; tenantId: string; name: string; stockControlled: boolean; stockMin: Prisma.Decimal | null },
  balanceAfter: Prisma.Decimal,
  now = new Date(),
): Promise<void> {
  if (!product.stockControlled) return;
  const day = now.toISOString().slice(0, 10);
  if (balanceAfter.lte(0)) {
    await emitStockNotification(tx, {
      tenantId: product.tenantId,
      ruleKey: 'stockOut',
      dedupeKey: `stockOut:${product.id}:${day}`,
      severity: 'CRITICAL',
      title: `Produto sem estoque: ${product.name}`,
      body: `O saldo central de "${product.name}" chegou a 0. O item foi indisponibilizado automaticamente nos canais até nova entrada de estoque.`,
      href: `/products?edit=${product.id}`,
    });
    return;
  }
  if (product.stockMin !== null && balanceAfter.lte(product.stockMin)) {
    const exactMin = balanceAfter.equals(product.stockMin);
    await emitStockNotification(tx, {
      tenantId: product.tenantId,
      ruleKey: 'lowStock',
      dedupeKey: `productLowStock:${product.id}:${day}`,
      severity: 'WARNING',
      title: exactMin ? `Estoque atingiu o mínimo: ${product.name}` : `Estoque baixo: ${product.name}`,
      body: `"${product.name}" está com saldo ${balanceAfter.toFixed(3)} (mínimo configurado: ${product.stockMin.toFixed(3)}).`,
      href: `/products?edit=${product.id}`,
    });
  }
}

export async function recordInsufficientStockAttempt(
  db: PrismaClient,
  input: { tenantId: string; productId?: string; productName?: string; channel: DistributionChannel | OrderChannel; requested?: number; available?: number; now?: Date },
): Promise<void> {
  const now = input.now ?? new Date();
  const origin = originForChannel(input.channel);
  const label = STOCK_ORIGIN_LABELS[origin];
  const minuteBucket = now.toISOString().slice(0, 16);
  const target = input.productName ?? input.productId ?? 'produto';
  const detail = input.requested !== undefined && input.available !== undefined
    ? `Tentativa de venda de ${input.requested} unidade(s) de "${target}" pelo canal ${label} com saldo disponível ${input.available}. Venda bloqueada automaticamente.`
    : `Tentativa de venda sem saldo suficiente pelo canal ${label} (${target}). Venda bloqueada automaticamente.`;
  await emitStockNotification(db, {
    tenantId: input.tenantId,
    ruleKey: 'stockAttemptFailed',
    dedupeKey: `stockAttempt:${input.productId ?? 'order'}:${origin}:${minuteBucket}`,
    severity: 'WARNING',
    title: `Tentativa de venda sem saldo (${label})`,
    body: detail,
    href: input.productId ? `/products?edit=${input.productId}` : '/products',
  });
}

export async function checkProductStockDivergence(db: PrismaClient | Prisma.TransactionClient, tenantId: string, productId: string) {
  const [product, agg] = await Promise.all([
    db.product.findFirst({ where: { id: productId, tenantId }, select: { id: true, name: true, stockControlled: true, stockQuantity: true } }),
    db.productStockMovement.aggregate({ where: { tenantId, productId }, _sum: { quantity: true }, _count: { _all: true } }),
  ]);
  if (!product) return null;
  const ledgerSum = agg._sum.quantity ?? new Prisma.Decimal(0);
  const current = product.stockQuantity;
  const diff = agg._count._all > 0 ? current.sub(ledgerSum) : new Prisma.Decimal(0);
  const divergent = agg._count._all > 0 && !diff.isZero();
  if (divergent) {
    await emitStockNotification(db, {
      tenantId,
      ruleKey: 'stockDivergence',
      dedupeKey: `stockDivergence:${product.id}:${new Date().toISOString().slice(0, 10)}`,
      severity: 'CRITICAL',
      title: `Divergência de estoque: ${product.name}`,
      body: `Saldo registrado (${current.toFixed(3)}) difere da soma das movimentações (${ledgerSum.toFixed(3)}). Diferença: ${diff.toFixed(3)}.`,
      href: `/products?edit=${product.id}`,
    });
  }
  return { productId: product.id, name: product.name, stockQuantity: current.toFixed(3), ledgerSum: ledgerSum.toFixed(3), difference: diff.toFixed(3), movementCount: agg._count._all, divergent };
}

export class ProductStockError extends Error {
  constructor(
    readonly code: 'PRODUCT_NOT_FOUND' | 'STOCK_CONTROL_DISABLED' | 'INSUFFICIENT_STOCK' | 'INVALID_QUANTITY' | 'NOTHING_TO_RETURN' | 'RETURN_EXCEEDS_SOLD',
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type ManualStockInput = {
  tenantId: string;
  unitScopeId?: string | null;
  productId: string;
  type: 'PURCHASE' | 'ADJUSTMENT' | 'WASTE' | 'RETURN';
  action: 'ADD' | 'REMOVE' | 'SET';
  quantity: number;
  note?: string | null;
  actorUserId: string | null;
  origin?: ProductStockOrigin;
  reference?: string | null;
  orderId?: string | null;
  orderCode?: string | null;
  idempotencyKey?: string | null;
};

export async function applyManualProductStock(tx: Prisma.TransactionClient, input: ManualStockInput) {
  const locked = await tx.$queryRaw<Array<{ id: string; tenantId: string; unitId: string | null; name: string; stockControlled: boolean; stockQuantity: Prisma.Decimal; stockMin: Prisma.Decimal | null }>>(
    Prisma.sql`SELECT "id", "tenantId", "unitId", "name", "stockControlled", "stockQuantity", "stockMin" FROM "Product" WHERE "id" = ${input.productId} AND "tenantId" = ${input.tenantId} FOR UPDATE`,
  );
  const product = locked[0];
  if (!product) throw new ProductStockError('PRODUCT_NOT_FOUND', 404, 'Produto não encontrado.');
  if (input.unitScopeId && product.unitId && product.unitId !== input.unitScopeId) throw new ProductStockError('PRODUCT_NOT_FOUND', 404, 'Produto não encontrado nesta unidade.');
  if (!product.stockControlled) throw new ProductStockError('STOCK_CONTROL_DISABLED', 409, 'Ative o controle de saldo do produto antes de registrar movimentações.');

  if (input.idempotencyKey) {
    const existing = await tx.productStockMovement.findFirst({ where: { tenantId: input.tenantId, productId: product.id, idempotencyKey: input.idempotencyKey } });
    if (existing) return { movement: existing, stockQuantity: product.stockQuantity, duplicate: true as const };
  }

  const balanceBefore = new Prisma.Decimal(product.stockQuantity);
  const rawQty = new Prisma.Decimal(input.quantity);
  let delta: Prisma.Decimal;
  let balanceAfter: Prisma.Decimal;
  if (input.action === 'SET') {
    if (rawQty.lt(0)) throw new ProductStockError('INVALID_QUANTITY', 400, 'O saldo não pode ser negativo.');
    balanceAfter = rawQty;
    delta = balanceAfter.sub(balanceBefore);
  } else {
    if (!rawQty.gt(0)) throw new ProductStockError('INVALID_QUANTITY', 400, 'Informe uma quantidade positiva.');
    delta = input.action === 'ADD' ? rawQty : rawQty.negated();
    balanceAfter = balanceBefore.add(delta);
    if (balanceAfter.lt(0)) throw new ProductStockError('INSUFFICIENT_STOCK', 409, 'Saldo insuficiente para essa baixa.');
  }

  const origin = input.origin ?? (
    input.type === 'RETURN' ? ProductStockOrigin.RETURN
      : input.action === 'SET' || input.type === 'ADJUSTMENT' ? ProductStockOrigin.MANUAL_ADJUSTMENT
      : input.action === 'ADD' ? ProductStockOrigin.MANUAL_ENTRY
      : ProductStockOrigin.MANUAL_EXIT
  );

  await tx.product.update({ where: { id: product.id }, data: { stockQuantity: balanceAfter } });
  const movement = await tx.productStockMovement.create({
    data: {
      tenantId: product.tenantId,
      unitId: product.unitId,
      productId: product.id,
      type: input.type as ProductStockMovementType,
      origin,
      quantity: delta,
      balanceBefore,
      balanceAfter,
      reference: input.reference ?? input.orderId ?? null,
      orderId: input.orderId ?? null,
      orderCode: input.orderCode ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
      note: input.note?.trim() || (input.action === 'SET' ? `Ajuste direto de saldo (${balanceBefore.toFixed(3)} → ${balanceAfter.toFixed(3)})` : null),
      actorUserId: input.actorUserId,
    },
  });
  await recordStockAlertsAfterChange(tx, product, balanceAfter);
  return { movement, stockQuantity: balanceAfter, duplicate: false as const };
}


export async function returnOrderProductStock(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    orderId: string;
    orderCode: string;
    actorUserId: string | null;
    items: Array<{ productId: string; quantity: number }>;
    reason?: string | null;
    returnId?: string | null;
  },
) {
  const results: Array<{ productId: string; returned: string; stockQuantity: string; duplicate: boolean }> = [];
  for (const line of input.items) {
    const qty = new Prisma.Decimal(line.quantity);
    if (!qty.gt(0)) throw new ProductStockError('INVALID_QUANTITY', 400, 'Informe uma quantidade positiva para devolução.');
    const idempotencyKey = input.returnId ? `return:${input.orderId}:${input.returnId}:${line.productId}` : null;
    if (idempotencyKey) {
      const existing = await tx.productStockMovement.findFirst({ where: { tenantId: input.tenantId, productId: line.productId, idempotencyKey } });
      if (existing) {
        const current = await tx.product.findUniqueOrThrow({ where: { id: line.productId }, select: { stockQuantity: true } });
        results.push({ productId: line.productId, returned: existing.quantity.toFixed(3), stockQuantity: current.stockQuantity.toFixed(3), duplicate: true });
        continue;
      }
    }
    const locked = await tx.$queryRaw<Array<{ id: string; tenantId: string; unitId: string | null; name: string; stockControlled: boolean; stockQuantity: Prisma.Decimal; stockMin: Prisma.Decimal | null }>>(
      Prisma.sql`SELECT "id", "tenantId", "unitId", "name", "stockControlled", "stockQuantity", "stockMin" FROM "Product" WHERE "id" = ${line.productId} AND "tenantId" = ${input.tenantId} FOR UPDATE`,
    );
    const product = locked[0];
    if (!product) throw new ProductStockError('PRODUCT_NOT_FOUND', 404, 'Produto não encontrado.');

    const movements = await tx.productStockMovement.findMany({
      where: {
        tenantId: input.tenantId,
        productId: product.id,
        OR: [{ orderId: input.orderId }, { reference: input.orderId }],
        type: { in: [ProductStockMovementType.ORDER_CONSUMPTION, ProductStockMovementType.ORDER_REVERSAL, ProductStockMovementType.RETURN] },
      },
      select: { quantity: true },
    });
    const net = movements.reduce((sum, item) => sum.add(item.quantity), new Prisma.Decimal(0));
    const returnable = net.lt(0) ? net.negated() : new Prisma.Decimal(0);
    if (!returnable.gt(0)) throw new ProductStockError('NOTHING_TO_RETURN', 409, 'Este pedido não possui saldo baixado disponível para devolução neste produto.');
    if (qty.gt(returnable)) throw new ProductStockError('RETURN_EXCEEDS_SOLD', 409, `Quantidade devolvida (${qty.toFixed(3)}) excede o saldo disponível para devolução neste pedido (${returnable.toFixed(3)}).`);

    const balanceBefore = new Prisma.Decimal(product.stockQuantity);
    const balanceAfter = balanceBefore.add(qty);
    await tx.product.update({ where: { id: product.id }, data: { stockQuantity: balanceAfter } });
    await tx.productStockMovement.create({
      data: {
        tenantId: input.tenantId,
        unitId: product.unitId,
        productId: product.id,
        type: ProductStockMovementType.RETURN,
        origin: ProductStockOrigin.RETURN,
        quantity: qty,
        balanceBefore,
        balanceAfter,
        reference: input.orderId,
        orderId: input.orderId,
        orderCode: input.orderCode,
        idempotencyKey,
        note: input.reason?.trim() ? `Devolução confirmada do pedido ${input.orderCode}: ${input.reason.trim()}` : `Devolução confirmada do pedido ${input.orderCode}`,
        actorUserId: input.actorUserId,
      },
    });
    await recordStockAlertsAfterChange(tx, product, balanceAfter);
    results.push({ productId: product.id, returned: qty.toFixed(3), stockQuantity: balanceAfter.toFixed(3), duplicate: false });
  }
  return results;
}
