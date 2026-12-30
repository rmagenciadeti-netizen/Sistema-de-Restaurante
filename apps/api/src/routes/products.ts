import { Router } from 'express';
import { Prisma, ProductStockMovementType, ProductStockOrigin } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireTenant } from '../middleware/auth';
import { ALL_TENANT_ROLES, MANAGEMENT_ROLES, allowRead, requireRoles } from '../lib/permissions';
import { parseImageDataUrl, toDataUrl } from '../lib/product-image';
import { createProductSchema as createSchema, duplicateMessage, emptyToNull, productSchema as schema, productScope, validateCatalogFields } from '../lib/product-models-fields';
import { applyManualProductStock, checkProductStockDivergence, ProductStockError, recordStockAlertsAfterChange, STOCK_ORIGIN_LABELS } from '../lib/product-stock';
import { serializable } from '../lib/serializable';
import { productModelRoutes } from './product-models';
import { syncProductToMarketplaces } from '../lib/marketplace-rm-connect';
import { notifyWebhookEvent } from './webhooks';


export const productRoutes = Router();
productRoutes.use(requireAuth, requireTenant, allowRead(ALL_TENANT_ROLES, MANAGEMENT_ROLES));
// Product models (pastel, açaí): create/read/update the product together with its groups, recipe and pricing in one operation.
productRoutes.use(productModelRoutes);
const stockMovementSchema = z.object({
  type: z.enum(['PURCHASE', 'ADJUSTMENT', 'WASTE', 'RETURN']),
  action: z.enum(['ADD', 'REMOVE', 'SET']),
  quantity: z.number().min(0).max(999999999.999).refine(value => new Prisma.Decimal(value).decimalPlaces() <= 3),
  note: z.string().trim().max(500).optional(),
  orderId: z.string().uuid().optional(),
  idempotencyKey: z.string().trim().min(4).max(100).optional(),
}).refine(
  value => (value.action === 'SET' ? value.type === 'ADJUSTMENT' && value.quantity >= 0 : value.quantity > 0)
    && !(value.type === 'PURCHASE' && value.action === 'REMOVE')
    && !(value.type === 'RETURN' && value.action === 'REMOVE')
    && !(value.type === 'WASTE' && value.action !== 'REMOVE'),
  'Movement type and direction are incompatible',
);
const priceText = z.string().regex(/^\d{1,10}(?:\.\d{1,2})?$/);
const bulkPricesSchema = z.object({
  items: z.array(z.object({ id: z.string().uuid(), expectedPrice: priceText, price: priceText })).min(1).max(100),
}).refine(value => new Set(value.items.map(item => item.id.toLowerCase())).size === value.items.length, 'Duplicate product');
const categorySchema = z.object({ name: z.string().trim().min(2).max(100) });
productRoutes.get('/categories', async (req, res, next) => {
  try {
    const items = await prisma.productCategory.findMany({ where: { tenantId: req.auth!.tenantId! }, orderBy: { name: 'asc' } });
    return res.json({ items, total: items.length });
  } catch (error) { return next(error); }
});
productRoutes.post('/categories', async (req, res, next) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Informe um nome de categoria válido.' });
  try {
    const item = await prisma.productCategory.create({ data: { tenantId: req.auth!.tenantId!, name: parsed.data.name } });
    return res.status(201).json(item);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return res.status(409).json({ message: 'Já existe uma categoria com esse nome.' });
    return next(error);
  }
});
productRoutes.patch('/categories/:id', async (req, res, next) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Informe um nome de categoria válido.' });
  try {
    const result = await prisma.productCategory.updateMany({ where: { id: req.params.id, tenantId: req.auth!.tenantId! }, data: { name: parsed.data.name } });
    if (!result.count) return res.status(404).json({ message: 'Categoria não encontrada.' });
    return res.json({ updated: true });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return res.status(409).json({ message: 'Já existe uma categoria com esse nome.' });
    return next(error);
  }
});
productRoutes.get('/', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1); const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 25));
    const where = { tenantId: req.auth!.tenantId!, ...(req.auth!.unitId ? { OR: [{ unitId: req.auth!.unitId }, { unitId: null }] } : {}) };
    const [items, total] = await Promise.all([prisma.product.findMany({ where, include: { category: true, sector: true, image: { select: { updatedAt: true } } }, orderBy: { name: 'asc' }, skip: (page - 1) * pageSize, take: pageSize }), prisma.product.count({ where })]);
    // Unit-bound users see (and sell at) the price their unit has set, when there is one.
    const overrides = req.auth!.unitId ? new Map((await prisma.productUnitPrice.findMany({ where: { tenantId: req.auth!.tenantId!, unitId: req.auth!.unitId, productId: { in: items.map(item => item.id) } }, select: { productId: true, price: true } })).map(row => [row.productId, row.price])) : null;
    return res.json({ items: overrides?.size ? items.map(item => (overrides.has(item.id) ? { ...item, price: overrides.get(item.id)! } : item)) : items, total, page, pageSize });
  } catch (error) { return next(error); }
});
productRoutes.get('/:id/unit-prices', async (req, res, next) => {
  try {
    const tenantId = req.auth!.tenantId!;
    const product = await prisma.product.findFirst({ where: { id: req.params.id, tenantId }, select: { id: true, price: true } });
    if (!product) return res.status(404).json({ message: 'Product not found' });
    const units = await prisma.unit.findMany({ where: { tenantId, ...(req.auth!.unitId ? { id: req.auth!.unitId } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
    const rows = await prisma.productUnitPrice.findMany({ where: { tenantId, productId: product.id } });
    return res.json({ basePrice: product.price, items: units.map(unit => ({ unitId: unit.id, unit: unit.name, price: rows.find(row => row.unitId === unit.id)?.price ?? null })) });
  } catch (error) { return next(error); }
});
// A null price removes the override and the unit goes back to the product's own price. Writes are management-only (allowRead above).
productRoutes.put('/:id/unit-prices/:unitId', async (req, res, next) => {
  try {
    const parsed = z.object({ price: z.number().min(0).max(9_999_999).multipleOf(0.01).nullable() }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const tenantId = req.auth!.tenantId!;
    if (req.auth!.unitId && req.auth!.unitId !== req.params.unitId) return res.status(403).json({ message: 'Unit not allowed' });
    const [product, unit] = await Promise.all([prisma.product.findFirst({ where: { id: req.params.id, tenantId }, select: { id: true } }), prisma.unit.findFirst({ where: { id: req.params.unitId, tenantId }, select: { id: true } })]);
    if (!product || !unit) return res.status(404).json({ message: 'Product or unit not found' });
    if (parsed.data.price === null) await prisma.productUnitPrice.deleteMany({ where: { tenantId, productId: product.id, unitId: unit.id } });
    else await prisma.productUnitPrice.upsert({ where: { productId_unitId: { productId: product.id, unitId: unit.id } }, create: { tenantId, productId: product.id, unitId: unit.id, price: parsed.data.price }, update: { price: parsed.data.price } });
    await prisma.auditLog.create({ data: { tenantId, actorUserId: req.auth!.userId, action: 'PRODUCT_UNIT_PRICE_SET', entityType: 'Product', entityId: product.id, metadata: { unitId: unit.id, price: parsed.data.price } } });
    const fresh = await prisma.product.findUnique({ where: { id: product.id }, select: { code: true, price: true, active: true } });
    if (fresh?.code) {
      await syncProductToMarketplaces(prisma, tenantId, { code: fresh.code, price: parsed.data.price !== null ? new Prisma.Decimal(parsed.data.price) : fresh.price, active: fresh.active }, unit.id);
    }
    return res.status(204).end();
  } catch (error) { return next(error); }
});
productRoutes.post('/', async (req, res, next) => {
  try {
    const parsed = createSchema.safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const { unitId, categoryId, sectorId, initialStock = 0, ...rawData } = parsed.data; const data = emptyToNull(rawData); const effectiveUnitId = unitId ?? req.auth!.unitId;
    if (initialStock > 0 && !data.stockControlled) return res.status(400).json({ message: 'Ative o controle de saldo antes de informar o estoque inicial.' });
    if (effectiveUnitId && !await prisma.unit.findFirst({ where: { id: effectiveUnitId, tenantId: req.auth!.tenantId! } })) return res.status(400).json({ message: 'Unit does not belong to this tenant' });
    if (categoryId && !await prisma.productCategory.findFirst({ where: { id: categoryId, tenantId: req.auth!.tenantId! } })) return res.status(400).json({ message: 'Category does not belong to this tenant' });
    if (sectorId && !await prisma.productionSector.findFirst({ where: { id: sectorId, tenantId: req.auth!.tenantId! } })) return res.status(400).json({ message: 'Production sector does not belong to this tenant' });
    const invalid = await validateCatalogFields(req.auth!.tenantId!, data); if (invalid) return res.status(400).json({ message: invalid });
    const item = await serializable(prisma, async tx => {
      const product = await tx.product.create({ data: { ...data, stockQuantity: initialStock, tenantId: req.auth!.tenantId!, unitId: effectiveUnitId, categoryId, sectorId } });
      if (initialStock > 0) {
        await tx.productStockMovement.create({
          data: {
            tenantId: product.tenantId, unitId: product.unitId, productId: product.id, type: ProductStockMovementType.ADJUSTMENT, origin: ProductStockOrigin.MANUAL_ENTRY,
            quantity: initialStock, balanceBefore: 0, balanceAfter: initialStock, note: 'Estoque inicial do cadastro', actorUserId: req.auth!.userId,
          },
        });
      }
      if (product.stockControlled) await recordStockAlertsAfterChange(tx, product, product.stockQuantity);
      await tx.auditLog.create({ data: { tenantId: req.auth!.tenantId!, actorUserId: req.auth!.userId, action: 'PRODUCT_CREATED', entityType: 'Product', entityId: product.id } });
      await tx.priceHistory.create({ data: { tenantId: product.tenantId, productId: product.id, price: product.price, cost: product.cost, reason: 'PRODUCT_CREATED', actorUserId: req.auth!.userId } });
      return product;
    });
    return res.status(201).json(item);
  } catch (error) { const message = duplicateMessage(error); return message ? res.status(409).json({ message }) : next(error); }
});
productRoutes.patch('/prices/bulk', async (req, res, next) => {
  const parsed = bulkPricesSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
  try {
    const { tenantId, unitId, userId } = req.auth!;
    const products = await prisma.product.findMany({ where: { id: { in: parsed.data.items.map(i => i.id) }, tenantId: tenantId! }, select: { id: true, code: true, active: true } });
    const codeMap = new Map(products.map(p => [p.id, { code: p.code, active: p.active }]));
    await prisma.$transaction(async tx => {
      for (const item of [...parsed.data.items].sort((a, b) => a.id.localeCompare(b.id))) {
        const result = await tx.product.updateMany({
          where: { id: item.id, tenantId: tenantId!, ...(unitId ? { OR: [{ unitId }, { unitId: null }] } : {}), price: item.expectedPrice },
          data: { price: item.price },
        });
        if (result.count !== 1) throw new PriceConflictError();
        const priced = await tx.product.findUniqueOrThrow({ where: { id: item.id }, select: { price: true, cost: true } });
        await tx.priceHistory.create({ data: { tenantId: tenantId!, productId: item.id, price: priced.price, cost: priced.cost, reason: 'BULK_PRICE_UPDATE', actorUserId: userId } });
        await tx.auditLog.create({ data: { tenantId: tenantId!, actorUserId: userId, action: 'PRODUCT_PRICE_UPDATED', entityType: 'Product', entityId: item.id, metadata: { previousPrice: item.expectedPrice, price: item.price } } });
        
        const info = codeMap.get(item.id);
        if (info?.code) {
          await syncProductToMarketplaces(tx, tenantId!, { code: info.code, price: priced.price, active: info.active }, unitId);
        }
      }
    });
    return res.json({ updated: parsed.data.items.length });
  } catch (error) {
    if (error instanceof PriceConflictError) return res.status(409).json({ message: 'Um produto foi alterado ou não está disponível. Atualize a lista e revise os preços.' });
    return next(error);
  }
});
productRoutes.get('/:id/stock-movements', async (req, res, next) => {
  try {
    const product = await prisma.product.findFirst({ where: productScope(req, req.params.id), select: { id: true, name: true, stockControlled: true, stockQuantity: true, stockMin: true, measureUnit: true } });
    if (!product) return res.status(404).json({ message: 'Product not found' });
    const origin = typeof req.query.origin === 'string' && req.query.origin in ProductStockOrigin ? req.query.origin as ProductStockOrigin : undefined;
    const take = Math.min(200, Math.max(1, Number(req.query.take) || 100));
    const rows = await prisma.productStockMovement.findMany({
      where: { productId: product.id, tenantId: req.auth!.tenantId!, ...(origin ? { origin } : {}) },
      orderBy: { createdAt: 'desc' },
      take,
    });
    const actorIds = [...new Set(rows.map(row => row.actorUserId).filter((id): id is string => Boolean(id)))];
    const actors = actorIds.length
      ? new Map((await prisma.user.findMany({ where: { id: { in: actorIds }, tenantId: req.auth!.tenantId! }, select: { id: true, name: true } })).map(user => [user.id, user.name]))
      : new Map<string, string>();
    const items = rows.map(row => ({
      ...row,
      originLabel: STOCK_ORIGIN_LABELS[row.origin] ?? row.origin,
      actorName: row.actorUserId ? actors.get(row.actorUserId) ?? null : null,
    }));
    const consistency = await checkProductStockDivergence(prisma, req.auth!.tenantId!, product.id);
    return res.json({ items, total: items.length, product, consistency });
  } catch (error) { return next(error); }
});
productRoutes.post('/:id/stock-movements', requireRoles(...MANAGEMENT_ROLES), async (req, res, next) => {
  const parsed = stockMovementSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Movimentação de estoque inválida.', errors: parsed.error.flatten() });
  try {
    const result = await serializable(prisma, async tx => {
      const moved = await applyManualProductStock(tx, {
        tenantId: req.auth!.tenantId!,
        unitScopeId: req.auth!.unitId ?? null,
        productId: req.params.id,
        type: parsed.data.type,
        action: parsed.data.action,
        quantity: parsed.data.quantity,
        note: parsed.data.note ?? null,
        actorUserId: req.auth!.userId,
        orderId: parsed.data.orderId ?? null,
        idempotencyKey: parsed.data.idempotencyKey ?? null,
      });
      if (!moved.duplicate) {
        await tx.auditLog.create({
          data: {
            tenantId: req.auth!.tenantId!, actorUserId: req.auth!.userId, action: 'PRODUCT_STOCK_MOVED', entityType: 'Product', entityId: req.params.id,
            metadata: { type: parsed.data.type, action: parsed.data.action, quantity: moved.movement.quantity.toString(), balanceBefore: moved.movement.balanceBefore?.toString() ?? null, balanceAfter: moved.movement.balanceAfter?.toString() ?? null, origin: moved.movement.origin },
          },
        });
      }
      return moved;
    });
    return res.status(result.duplicate ? 200 : 201).json({ movement: { ...result.movement, originLabel: STOCK_ORIGIN_LABELS[result.movement.origin] }, stockQuantity: result.stockQuantity, duplicate: result.duplicate });
  } catch (error) {
    if (error instanceof ProductStockError) return res.status(error.status).json({ message: error.message, code: error.code });
    return next(error);
  }
});
productRoutes.get('/:id/image', async (req, res, next) => {
  try {
    const product = await prisma.product.findFirst({ where: productScope(req, req.params.id), select: { image: true } }); if (!product) return res.status(404).json({ message: 'Product not found' });
    if (!product.image) return res.status(404).json({ message: 'O produto não tem foto.' });
    return res.json({ dataUrl: toDataUrl(product.image.contentType, product.image.data) });
  } catch (error) { return next(error); }
});
productRoutes.put('/:id/image', async (req, res, next) => {
  try {
    const parsed = z.object({ dataUrl: z.string().max(450_000) }).safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed' });
    const image = parseImageDataUrl(parsed.data.dataUrl); if ('error' in image) return res.status(400).json({ message: image.error });
    const product = await prisma.product.findFirst({ where: productScope(req, req.params.id), select: { id: true } }); if (!product) return res.status(404).json({ message: 'Product not found' });
    await prisma.productImage.upsert({ where: { productId: product.id }, create: { productId: product.id, ...image }, update: { ...image } });
    await prisma.auditLog.create({ data: { tenantId: req.auth!.tenantId!, actorUserId: req.auth!.userId, action: 'PRODUCT_IMAGE_SET', entityType: 'Product', entityId: product.id, metadata: { bytes: image.data.length } } });
    return res.json({ productId: product.id, bytes: image.data.length });
  } catch (error) { return next(error); }
});
productRoutes.delete('/:id/image', async (req, res, next) => {
  try {
    const product = await prisma.product.findFirst({ where: productScope(req, req.params.id), select: { id: true } }); if (!product) return res.status(404).json({ message: 'Product not found' });
    await prisma.productImage.deleteMany({ where: { productId: product.id } });
    await prisma.auditLog.create({ data: { tenantId: req.auth!.tenantId!, actorUserId: req.auth!.userId, action: 'PRODUCT_IMAGE_REMOVED', entityType: 'Product', entityId: product.id } });
    return res.json({ productId: product.id, removed: true });
  } catch (error) { return next(error); }
});
productRoutes.patch('/:id', async (req, res, next) => {
  try {
    const parsed = schema.partial().safeParse(req.body); if (!parsed.success) return res.status(400).json({ message: 'Validation failed', errors: parsed.error.flatten() });
    const where = { id: req.params.id, tenantId: req.auth!.tenantId!, ...(req.auth!.unitId ? { OR: [{ unitId: req.auth!.unitId }, { unitId: null }] } : {}) };
    const current = await prisma.product.findFirst({ where }); if (!current) return res.status(404).json({ message: 'Product not found' });
    const unitId = parsed.data.unitId === undefined ? current.unitId : (parsed.data.unitId ?? req.auth!.unitId);
    if (parsed.data.stockControlled === false && current.stockQuantity.gt(0)) return res.status(409).json({ message: 'Zere o saldo do produto antes de desativar o controle de estoque.' });
    if (parsed.data.unitId !== undefined && unitId !== current.unitId && current.stockControlled) return res.status(409).json({ message: 'Transfira ou zere o saldo e desative o controle antes de mudar a unidade do produto.' });
    if (unitId && !await prisma.unit.findFirst({ where: { id: unitId, tenantId: req.auth!.tenantId! } })) return res.status(400).json({ message: 'Unit does not belong to this tenant' });
    if (parsed.data.categoryId && !await prisma.productCategory.findFirst({ where: { id: parsed.data.categoryId, tenantId: req.auth!.tenantId! } })) return res.status(400).json({ message: 'Category does not belong to this tenant' });
    if (parsed.data.sectorId && !await prisma.productionSector.findFirst({ where: { id: parsed.data.sectorId, tenantId: req.auth!.tenantId! } })) return res.status(400).json({ message: 'Production sector does not belong to this tenant' });
    const invalid = await validateCatalogFields(req.auth!.tenantId!, parsed.data, current); if (invalid) return res.status(400).json({ message: invalid });
    const { unitId: _unitId, ...rawData } = parsed.data; const data = emptyToNull(rawData); const updated = await prisma.product.update({ where: { id: current.id }, data: { ...data, ...(parsed.data.unitId !== undefined ? { unitId } : {}) } });
    await prisma.auditLog.create({ data: { tenantId: req.auth!.tenantId!, actorUserId: req.auth!.userId, action: 'PRODUCT_UPDATED', entityType: 'Product', entityId: updated.id } });
    if (!updated.price.equals(current.price) || updated.active !== current.active) {
      await syncProductToMarketplaces(prisma, req.auth!.tenantId!, updated, updated.unitId);
    }
    if (!updated.price.equals(current.price) || (updated.cost?.toString() ?? null) !== (current.cost?.toString() ?? null)) {
      await prisma.priceHistory.create({ data: { tenantId: updated.tenantId, productId: updated.id, price: updated.price, cost: updated.cost, reason: 'PRODUCT_UPDATE', actorUserId: req.auth!.userId } });
    }
    notifyWebhookEvent(updated.tenantId, 'product.updated', { productId: updated.id, name: updated.name, price: Number(updated.price), active: updated.active, unitId: updated.unitId });
    return res.json(updated);
  } catch (error) { const message = duplicateMessage(error); return message ? res.status(409).json({ message }) : next(error); }
});

class PriceConflictError extends Error {}
