import { Router } from 'express';
import { OrderChannel, OrderStatus, Prisma, ProductStockOrigin } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { MANAGEMENT_ROLES, SALES_ROLES, requireRoles } from '../lib/permissions';
import { serializable } from '../lib/serializable';
import { createOrder, OrderEngineError } from '../lib/order-engine';
import { OrderInventoryError } from '../lib/order-inventory';
import { applyStatusSideEffects } from '../lib/order-effects';
import { channelWhere, evaluateStockState, ProductStockError, recordInsufficientStockAttempt, returnOrderProductStock } from '../lib/product-stock';
import { bestPromotion, type ActivePromotion } from '../lib/promotions';
import { positiveQuantitySchema } from '../lib/money';

// POS Maquininha — API de preparação para o futuro aplicativo nativo de maquininha (Escopo Mestre §13).
// Reutiliza 100% do cadastro único de produtos (`Product`), o mesmo estoque central (`stockQuantity`),
// o mesmo motor de pedidos (`createOrder`) e o registro existente de maquininhas (`PosDevice`).
export const posTerminalRoutes = Router();
posTerminalRoutes.use(requireAuth, requireTenant, requireRoles(...SALES_ROLES));

posTerminalRoutes.get('/catalog', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const unitId = (typeof req.query.unitId === 'string' && /^[0-9a-f-]{36}$/i.test(req.query.unitId) && !req.auth!.unitId)
      ? req.query.unitId
      : req.auth!.unitId ?? null;
    const now = new Date();
    const unitScope = unitId ? { OR: [{ unitId }, { unitId: null }] } : {};
    const [products, promotionRows, unitPrices, devices] = await Promise.all([
      prisma.product.findMany({
        where: { tenantId, active: true, ...channelWhere('POS_TERMINAL'), ...unitScope },
        select: {
          id: true, name: true, code: true, barcode: true, description: true, price: true, measureUnit: true,
          isCombo: true, soldByWeight: true, allowFractionalQuantity: true, allowNotes: true, allowFreePrice: true,
          allowIngredientRemoval: true, allowIngredientSubstitution: true, packagingEnabled: true, packagingPrice: true,
          stockControlled: true, stockQuantity: true, stockMin: true, updatedAt: true,
          category: { select: { id: true, name: true } }, image: { select: { updatedAt: true } },
          modifierGroups: { select: { group: { select: { id: true, name: true, minSelect: true, maxSelect: true, pricingMode: true, active: true, options: { where: { active: true }, select: { id: true, name: true, price: true }, orderBy: { name: 'asc' } } } } } },
          comboComponents: { select: { quantity: true, product: { select: { id: true, name: true } } } },
        },
        orderBy: { name: 'asc' }, take: 1000,
      }),
      prisma.promotion.findMany({ where: { tenantId, active: true, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gte: now } }] }, include: { products: { select: { productId: true } } } }),
      unitId ? prisma.productUnitPrice.findMany({ where: { tenantId, unitId }, select: { productId: true, price: true } }) : Promise.resolve([]),
      prisma.posDevice.findMany({ where: { tenantId, active: true, ...(unitId ? { OR: [{ unitId }, { unitId: null }] } : {}) }, select: { id: true, provider: true, name: true, serial: true, unitId: true }, orderBy: { name: 'asc' } }),
    ]);

    const promotions: ActivePromotion[] = promotionRows.map(row => ({ name: row.name, type: row.type, value: row.value, startsAt: row.startsAt, endsAt: row.endsAt, active: row.active, productIds: row.products.map(link => link.productId) }));
    const ownPrice = new Map(unitPrices.map(row => [row.productId, row.price]));
    const items = products.map(product => {
      const basePrice = ownPrice.get(product.id) ?? product.price;
      const offer = bestPromotion(product.id, basePrice, promotions, now);
      const stock = evaluateStockState(product.stockControlled, product.stockQuantity, product.stockMin);
      return {
        id: product.id, name: product.name, code: product.code, barcode: product.barcode, description: product.description, category: product.category, measureUnit: product.measureUnit,
        price: basePrice.toFixed(2), promoPrice: offer.price.lt(basePrice) ? offer.price.toFixed(2) : null, promoName: offer.price.lt(basePrice) ? offer.promotion?.name ?? null : null,
        isCombo: product.isCombo, soldByWeight: product.soldByWeight, allowFractionalQuantity: product.allowFractionalQuantity, allowNotes: product.allowNotes, allowFreePrice: product.allowFreePrice,
        allowIngredientRemoval: product.allowIngredientRemoval, allowIngredientSubstitution: product.allowIngredientSubstitution, packagingEnabled: product.packagingEnabled, packagingPrice: product.packagingPrice.toFixed(2),
        stockControlled: product.stockControlled, stockQuantity: product.stockQuantity.toFixed(3), stockMin: product.stockMin ? product.stockMin.toFixed(3) : null,
        available: stock.available, soldOut: stock.zeroed, lowStock: stock.belowMin, imageVersion: product.image ? product.image.updatedAt.getTime() : null, updatedAt: product.updatedAt.toISOString(),
        comboComponents: product.comboComponents.map(component => ({ productId: component.product.id, name: component.product.name, quantity: component.quantity })),
        modifierGroups: product.modifierGroups.map(link => link.group).filter(group => group.active && group.options.length > 0).map(({ active: _active, ...group }) => group),
      };
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ channel: 'POS_TERMINAL', generatedAt: now.toISOString(), devices, items, total: items.length });
  } catch (error) { return next(error); }
});

posTerminalRoutes.get('/products/:id/stock', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const product = await prisma.product.findFirst({
      where: { id: req.params.id, tenantId, ...(req.auth!.unitId ? { OR: [{ unitId: req.auth!.unitId }, { unitId: null }] } : {}) },
      select: { id: true, name: true, active: true, availablePosTerminal: true, measureUnit: true, stockControlled: true, stockQuantity: true, stockMin: true, updatedAt: true },
    });
    if (!product) return res.status(404).json({ message: 'Produto não encontrado.' });
    const stock = evaluateStockState(product.stockControlled, product.stockQuantity, product.stockMin);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      productId: product.id, name: product.name, active: product.active, authorizedForPos: product.availablePosTerminal,
      measureUnit: product.measureUnit, stockControlled: product.stockControlled,
      stockQuantity: product.stockQuantity.toFixed(3), stockMin: product.stockMin ? product.stockMin.toFixed(3) : null,
      available: product.active && product.availablePosTerminal && stock.available, soldOut: stock.zeroed, lowStock: stock.belowMin,
      updatedAt: product.updatedAt.toISOString(),
    });
  } catch (error) { return next(error); }
});

const posOrderSchema = z.object({
  deviceId: z.string().uuid().optional(),
  unitId: z.string().uuid().optional(),
  customerName: z.string().trim().max(160).optional(),
  customerPhone: z.string().trim().max(30).optional(),
  clientRequestId: z.string().regex(/^[\w-]{8,64}$/).optional(),
  items: z.array(z.object({
    productId: z.string().uuid(),
    quantity: positiveQuantitySchema(999),
    weightKg: z.number().positive().max(999.999).optional(),
    unitPrice: z.number().min(0).max(9_999_999_999.99).refine(value => new Prisma.Decimal(value).decimalPlaces() <= 2).optional(),
    withPackaging: z.boolean().optional(),
    notes: z.string().trim().max(500).optional(),
    modifiers: z.array(z.object({ optionId: z.string().uuid(), quantity: z.number().int().positive().max(20).optional() })).max(30).optional(),
  })).min(1).max(100),
});

posTerminalRoutes.post('/orders', async (req, res, next) => {
  const parsed = posOrderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
  const tenantId = req.auth!.tenantId!;
  try {
    let deviceUnitId: string | null = null;
    if (parsed.data.deviceId) {
      const device = await prisma.posDevice.findFirst({ where: { id: parsed.data.deviceId, tenantId, active: true }, select: { id: true, unitId: true } });
      if (!device) return res.status(404).json({ message: 'Maquininha não encontrada ou inativa.' });
      deviceUnitId = device.unitId;
    }
    const unitId = parsed.data.unitId ?? req.auth!.unitId ?? deviceUnitId;
    if (parsed.data.unitId && req.auth!.unitId && parsed.data.unitId !== req.auth!.unitId) return res.status(403).json({ message: 'Unit access denied' });
    if (parsed.data.clientRequestId) {
      const existing = await prisma.order.findFirst({ where: { tenantId, clientRequestId: parsed.data.clientRequestId }, include: { items: true } });
      if (existing) return res.status(200).json({ ...existing, duplicate: true });
    }
    const order = await serializable(prisma, async tx => {
      const created = await createOrder(tx, {
        tenantId, unitId, channel: OrderChannel.POS, actorUserId: req.auth!.userId,
        distributionChannel: 'POS_TERMINAL', stockOrigin: ProductStockOrigin.POS_TERMINAL,
        clientRequestId: parsed.data.clientRequestId,
        customer: parsed.data.customerName ? { name: parsed.data.customerName, phone: parsed.data.customerPhone } : undefined,
        items: parsed.data.items,
      });
      await tx.auditLog.create({
        data: { tenantId, actorUserId: req.auth!.userId, action: 'POS_TERMINAL_ORDER_CREATED', entityType: 'Order', entityId: created.id, metadata: { deviceId: parsed.data.deviceId ?? null, total: created.total.toFixed(2) } },
      });
      return created;
    });
    return res.status(201).json(order);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && parsed.data.clientRequestId) {
      const existing = await prisma.order.findFirst({ where: { tenantId, clientRequestId: parsed.data.clientRequestId }, include: { items: true } });
      if (existing) return res.status(200).json({ ...existing, duplicate: true });
    }
    if (error instanceof OrderEngineError) return res.status(error.httpStatus).json({ message: error.reason });
    if (error instanceof OrderInventoryError) {
      if (error.reason === 'INSUFFICIENT_STOCK') await recordInsufficientStockAttempt(prisma, { tenantId, channel: 'POS_TERMINAL', ...error.detail });
      return res.status(409).json({ message: error.reason });
    }
    return next(error);
  }
});

posTerminalRoutes.post('/orders/:id/cancel', requireRoles(...MANAGEMENT_ROLES), async (req, res, next) => {
  try {
    const { tenantId, unitId, userId } = req.auth!;
    const result = await serializable(prisma, async tx => {
      const order = await tx.order.findFirst({ where: { id: req.params.id, tenantId: tenantId!, ...(unitId ? { unitId } : {}) }, include: { customer: true, deliveryJob: { select: { status: true } } } });
      if (!order) return { status: 404 as const, message: 'Pedido não encontrado.' };
      if (order.deliveryJob?.status === 'PICKED_UP' || order.deliveryJob?.status === 'DELIVERED') return { status: 409 as const, message: 'O pedido já saiu para entrega e não pode ser cancelado pela maquininha.' };
      if (order.status === OrderStatus.CANCELLED) return { status: 200 as const, order, duplicate: true };
      if (order.status === OrderStatus.COMPLETED) return { status: 409 as const, message: 'Pedidos finalizados devem usar devolução de estoque.' };
      if (await tx.payment.count({ where: { tenantId: order.tenantId, orderId: order.id, status: 'CONFIRMED' } }) > 0) return { status: 409 as const, message: 'Estorne os pagamentos confirmados antes de cancelar.' };
      const updated = await tx.order.update({ where: { id: order.id }, data: { status: OrderStatus.CANCELLED } });
      await applyStatusSideEffects(tx, order, OrderStatus.CANCELLED, userId);
      await tx.auditLog.create({ data: { tenantId: order.tenantId, actorUserId: userId, action: 'ORDER_STATUS_CHANGED', entityType: 'Order', entityId: order.id, metadata: { status: 'CANCELLED', origin: 'POS_TERMINAL' } } });
      return { status: 200 as const, order: updated, duplicate: false };
    });
    if (result.status !== 200) return res.status(result.status).json({ message: result.message });
    return res.json({ order: result.order, duplicate: result.duplicate });
  } catch (error) { return next(error); }
});

posTerminalRoutes.post('/orders/:id/return', requireRoles(...MANAGEMENT_ROLES), async (req, res, next) => {
  const parsed = z.object({
    confirmStockReturn: z.literal(true),
    reason: z.string().trim().min(3).max(300).optional(),
    returnId: z.string().trim().min(4).max(80).optional(),
    items: z.array(z.object({ productId: z.string().uuid(), quantity: positiveQuantitySchema(999) })).min(1).max(100),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Informe os itens e confirme o retorno ao estoque.' });
  try {
    const { tenantId, unitId, userId } = req.auth!;
    const result = await serializable(prisma, async tx => {
      const order = await tx.order.findFirst({ where: { id: req.params.id, tenantId: tenantId!, ...(unitId ? { unitId } : {}) }, select: { id: true, code: true, status: true } });
      if (!order) return { status: 404 as const, message: 'Pedido não encontrado.' };
      if (order.status === OrderStatus.CANCELLED) return { status: 409 as const, message: 'Pedidos cancelados já tiveram seu estoque estornado.' };
      const returned = await returnOrderProductStock(tx, {
        tenantId: tenantId!, orderId: order.id, orderCode: order.code, actorUserId: userId,
        items: parsed.data.items, reason: parsed.data.reason ?? null, returnId: parsed.data.returnId ?? null,
      });
      return { status: 200 as const, orderId: order.id, orderCode: order.code, items: returned };
    });
    if (result.status !== 200) return res.status(result.status).json({ message: result.message });
    return res.json(result);
  } catch (error) {
    if (error instanceof ProductStockError) return res.status(error.status).json({ message: error.message, code: error.code });
    return next(error);
  }
});

