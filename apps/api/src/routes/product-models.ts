import { Router, type NextFunction, type Request, type Response } from 'express';
import { Prisma, ProductStockMovementType, type Product } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { serializable } from '../lib/serializable';
import { canSeeCosts } from '../lib/redact';
import { FINANCE_ROLES, MANAGEMENT_ROLES, PRODUCTION_ROLES, requireRoles } from '../lib/permissions';
import { duplicateMessage, emptyToNull, initialStockField, productSchema, productScope, validateCatalogFields } from '../lib/product-models-fields';
import { isModelKey, modelIngredientIds, modelInputSchema, modelSectorIds, resolveModel, type ResolvedModel } from '../lib/product-models';
import { loadProductModel, syncProductModel } from '../lib/product-models-store';

// Mounted inside the products router (routes/products.ts), which already requires a signed-in user of a restaurant and limits writes to management roles.
export const productModelRoutes = Router();

const nameField = z.string({ error: 'Informe o nome do produto.' }).trim().min(2, 'O nome do produto precisa ter ao menos 2 letras.').max(160, 'O nome do produto pode ter até 160 caracteres.');
const productFields = productSchema.omit({ price: true }).extend({ name: nameField });
const createBody = z.object({ product: productFields.extend({ initialStock: initialStockField.optional() }), model: modelInputSchema });
// The unit never changes after creation and an omitted "active" must not reactivate a product, so neither has a default here.
const updateBody = z.object({ product: productFields.omit({ unitId: true }).extend({ active: z.boolean().optional() }).partial().optional(), model: modelInputSchema });

const invalid = (res: Response, error: z.ZodError) => res.status(400).json({ message: error.issues[0]?.message ?? 'Dados do produto inválidos.', errors: error.flatten() });
const readsRecipe = (role: NonNullable<Request['auth']>['role']) => PRODUCTION_ROLES.includes(role) || FINANCE_ROLES.includes(role);
const audit = (key: string, model: ResolvedModel) => ({ modelKey: key, sizes: model.sizes.length, groups: Object.fromEntries(model.groups.map(group => [group.role, group.options.length])), recipeLines: model.recipe?.ingredients.length ?? null });

// References that must belong to the restaurant (and to the user's unit, when bound to one); returns the Portuguese message of the first problem.
async function invalidReference(req: Request, refs: { unitId?: string | null; categoryId?: string | null; sectorId?: string | null; model: ResolvedModel; fields: Parameters<typeof validateCatalogFields>[1]; current?: Parameters<typeof validateCatalogFields>[2] }) {
  const tenantId = req.auth!.tenantId!;
  if (refs.unitId && !await prisma.unit.findFirst({ where: { id: refs.unitId, tenantId }, select: { id: true } })) return 'A unidade não pertence a este restaurante.';
  if (refs.categoryId && !await prisma.productCategory.findFirst({ where: { id: refs.categoryId, tenantId }, select: { id: true } })) return 'A categoria não pertence a este restaurante.';
  const sectorIds = [...new Set([refs.sectorId, ...modelSectorIds(refs.model)].filter((id): id is string => Boolean(id)))];
  if (sectorIds.length > 0 && await prisma.productionSector.count({ where: { id: { in: sectorIds }, tenantId } }) !== sectorIds.length) return 'Um dos setores de produção não pertence a este restaurante.';
  const ingredientIds = modelIngredientIds(refs.model);
  if (ingredientIds.length > 0 && await prisma.ingredient.count({ where: { id: { in: ingredientIds }, tenantId, active: true, ...(req.auth!.unitId ? { OR: [{ unitId: req.auth!.unitId }, { unitId: null }] } : {}) } }) !== ingredientIds.length) return 'Um dos ingredientes não existe, está inativo ou não pertence a este restaurante.';
  return validateCatalogFields(tenantId, refs.fields, refs.current);
}

async function modelResponse(req: Request, product: Product) {
  const role = req.auth!.role;
  const state = await loadProductModel(prisma, product, { recipe: readsRecipe(role), margin: canSeeCosts(role) });
  return state && { product, ...state };
}

function failure(error: unknown, res: Response, next: NextFunction) {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    return res.status(409).json({ message: error.meta?.modelName === 'Product' ? duplicateMessage(error) : 'Já existe um grupo ou uma opção com esse nome. Tente salvar novamente.' });
  }
  return next(error);
}

productModelRoutes.post('/models/:key', requireRoles(...MANAGEMENT_ROLES), async (req, res, next) => {
  try {
    const key = req.params.key;
    if (!isModelKey(key)) return res.status(404).json({ message: 'Modelo de produto não encontrado.' });
    const parsed = createBody.safeParse(req.body); if (!parsed.success) return invalid(res, parsed.error);
    const resolved = resolveModel(key, parsed.data.model); if ('error' in resolved) return res.status(400).json({ message: resolved.error });
    const { model } = resolved; const { tenantId, userId } = req.auth!;
    const { initialStock = 0, unitId, categoryId, sectorId, ...rawFields } = parsed.data.product; const fields = emptyToNull(rawFields); const effectiveUnitId = unitId ?? req.auth!.unitId;
    if (initialStock > 0 && !fields.stockControlled) return res.status(400).json({ message: 'Ative o controle de saldo antes de informar o estoque inicial.' });
    const problem = await invalidReference(req, { unitId: effectiveUnitId, categoryId, sectorId, model, fields }); if (problem) return res.status(400).json({ message: problem });
    const created = await serializable(prisma, async tx => {
      const product = await tx.product.create({ data: { ...fields, price: model.base, stockQuantity: initialStock, tenantId: tenantId!, unitId: effectiveUnitId, categoryId, sectorId, modelKey: key } });
      if (initialStock > 0) await tx.productStockMovement.create({ data: { tenantId: product.tenantId, unitId: product.unitId, productId: product.id, type: ProductStockMovementType.ADJUSTMENT, quantity: initialStock, note: 'Estoque inicial do cadastro', actorUserId: userId } });
      await tx.auditLog.create({ data: { tenantId: product.tenantId, actorUserId: userId, action: 'PRODUCT_CREATED', entityType: 'Product', entityId: product.id, metadata: audit(key, model) } });
      await tx.priceHistory.create({ data: { tenantId: product.tenantId, productId: product.id, price: product.price, cost: product.cost, reason: 'PRODUCT_CREATED', actorUserId: userId } });
      await syncProductModel(tx, { tenantId: product.tenantId, actorUserId: userId, product, model, previousConfig: null });
      return product;
    });
    return res.status(201).json(await modelResponse(req, await prisma.product.findUniqueOrThrow({ where: { id: created.id } })));
  } catch (error) { return failure(error, res, next); }
});

productModelRoutes.get('/:id/model', async (req, res, next) => {
  try {
    const product = await prisma.product.findFirst({ where: productScope(req, req.params.id) }); if (!product) return res.status(404).json({ message: 'Product not found' });
    const state = await modelResponse(req, product); if (!state) return res.status(404).json({ message: 'Este produto não foi cadastrado com um modelo.' });
    return res.json(state);
  } catch (error) { return next(error); }
});

// Full replacement of the model data (what the form sends); products, groups and options keep their ids.
productModelRoutes.put('/:id/model', requireRoles(...MANAGEMENT_ROLES), async (req, res, next) => {
  try {
    const parsed = updateBody.safeParse(req.body); if (!parsed.success) return invalid(res, parsed.error);
    const current = await prisma.product.findFirst({ where: productScope(req, req.params.id) }); if (!current) return res.status(404).json({ message: 'Product not found' });
    if (!isModelKey(current.modelKey)) return res.status(409).json({ message: 'Este produto não foi cadastrado com um modelo. Edite-o pelo cadastro comum de produtos.' });
    const resolved = resolveModel(current.modelKey, parsed.data.model); if ('error' in resolved) return res.status(400).json({ message: resolved.error });
    const { model } = resolved; const { tenantId, userId } = req.auth!;
    const { categoryId, sectorId, ...rawFields } = parsed.data.product ?? {}; const fields = emptyToNull(rawFields);
    if (fields.stockControlled === false && current.stockQuantity.gt(0)) return res.status(409).json({ message: 'Zere o saldo do produto antes de desativar o controle de estoque.' });
    const problem = await invalidReference(req, { categoryId, sectorId, model, fields, current }); if (problem) return res.status(400).json({ message: problem });
    await serializable(prisma, async tx => {
      const updated = await tx.product.update({ where: { id: current.id }, data: { ...fields, price: model.base, ...(categoryId !== undefined ? { categoryId } : {}), ...(sectorId !== undefined ? { sectorId } : {}) } });
      await tx.auditLog.create({ data: { tenantId: tenantId!, actorUserId: userId, action: 'PRODUCT_UPDATED', entityType: 'Product', entityId: updated.id, metadata: audit(current.modelKey!, model) } });
      if (!updated.price.equals(current.price) || (updated.cost?.toString() ?? null) !== (current.cost?.toString() ?? null)) await tx.priceHistory.create({ data: { tenantId: updated.tenantId, productId: updated.id, price: updated.price, cost: updated.cost, reason: 'PRODUCT_UPDATE', actorUserId: userId } });
      await syncProductModel(tx, { tenantId: updated.tenantId, actorUserId: userId, product: updated, model, previousConfig: current.modelConfig });
    });
    return res.json(await modelResponse(req, await prisma.product.findUniqueOrThrow({ where: { id: current.id } })));
  } catch (error) { return failure(error, res, next); }
});
