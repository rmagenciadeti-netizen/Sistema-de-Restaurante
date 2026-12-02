import { Prisma, type ModifierOption, type Product } from '@prisma/client';
import { MODEL_GROUPS, MODEL_LABELS, isModelKey, mlFromName, modelGroupName, normalizeName, readModelConfig, type GroupSpec, type ModelConfig, type ResolvedModel, type ResolvedOption } from './product-models';

type Tx = Prisma.TransactionClient;
type WantedGroup = { role: string; spec: GroupSpec; minSelect: number; maxSelect: number; options: ResolvedOption[] };
const sameQuantity = (a: Prisma.Decimal | null, b: Prisma.Decimal | null) => (a === null || b === null ? a === b : a.equals(b));

// First free "Tamanho — <product>" style name; `selfId` is the group being renamed, which never collides with itself.
async function freeGroupName(tx: Tx, tenantId: string, nameLabel: string, productName: string, selfId?: string) {
  const first = modelGroupName(nameLabel, productName);
  const taken = new Set((await tx.modifierGroup.findMany({ where: { tenantId, name: { startsWith: first.slice(0, Math.max(nameLabel.length + 4, first.length - 8)) }, ...(selfId ? { id: { not: selfId } } : {}) }, select: { name: true } })).map(row => row.name));
  for (let attempt = 0; attempt < 1000; attempt++) {
    const name = modelGroupName(nameLabel, productName, attempt);
    if (!taken.has(name)) return name;
  }
  throw new Error('MODEL_GROUP_NAME_UNAVAILABLE');
}

// Options are matched by name, so their ids stay the same on every save (orders, menus and the PDV keep pointing at them); options that left the form are
// deactivated, never deleted, and come back on the same row if they are added again.
async function reconcileOptions(tx: Tx, groupId: string, existing: ModifierOption[], desired: ResolvedOption[]) {
  const byName = new Map(existing.map(row => [normalizeName(row.name), row]));
  const keep = new Set<string>(); const create: Prisma.ModifierOptionCreateManyInput[] = [];
  for (const option of desired) {
    const data = { name: option.name, price: option.price, sectorId: option.sectorId, ingredientId: option.ingredientId, ingredientQuantity: option.ingredientQuantity };
    const row = byName.get(normalizeName(option.name));
    if (!row) { create.push({ groupId, ...data, active: true }); continue; }
    keep.add(row.id);
    if (row.name !== data.name || !row.price.equals(data.price) || row.sectorId !== data.sectorId || row.ingredientId !== data.ingredientId || !sameQuantity(row.ingredientQuantity, data.ingredientQuantity) || !row.active) await tx.modifierOption.update({ where: { id: row.id }, data: { ...data, active: true } });
  }
  const removed = existing.filter(row => row.active && !keep.has(row.id)).map(row => row.id);
  if (removed.length > 0) await tx.modifierOption.updateMany({ where: { id: { in: removed } }, data: { active: false } });
  if (create.length > 0) await tx.modifierOption.createMany({ data: create });
}

// Writes everything a model owns besides the product row: its groups and options, the link to the product, the recipe and the desired margin.
export async function syncProductModel(tx: Tx, args: { tenantId: string; actorUserId: string; product: { id: string; name: string }; model: ResolvedModel; previousConfig: unknown }) {
  const { tenantId, actorUserId, product, model } = args;
  const previous = readModelConfig(args.previousConfig);
  const wanted: WantedGroup[] = [{ role: 'size', spec: MODEL_GROUPS[model.key].size, minSelect: 1, maxSelect: 1, options: model.sizes }, ...model.groups];
  const priorIds = Object.values(previous.groups);
  const prior = priorIds.length > 0 ? await tx.modifierGroup.findMany({ where: { id: { in: priorIds }, tenantId }, include: { options: true, products: { select: { productId: true } } } }) : [];
  const byId = new Map(prior.map(group => [group.id, group]));
  const linked = new Set((await tx.productModifierGroup.findMany({ where: { productId: product.id }, select: { groupId: true } })).map(link => link.groupId));
  const groups: Record<string, string> = {}; const sizeMl: Record<string, number> = {};

  for (const entry of wanted) {
    let group = byId.get(previous.groups[entry.role] ?? '');
    // A group that got linked to another product since is no longer private: it is left as it is and this product gets its own.
    if (group && group.products.some(link => link.productId !== product.id)) {
      if (linked.delete(group.id)) await tx.productModifierGroup.deleteMany({ where: { productId: product.id, groupId: group.id } });
      group = undefined;
    }
    if (entry.options.length === 0) {
      if (group) {
        if (group.active) await tx.modifierGroup.update({ where: { id: group.id }, data: { active: false } });
        await tx.modifierOption.updateMany({ where: { groupId: group.id, active: true }, data: { active: false } });
        groups[entry.role] = group.id;
      }
      continue;
    }
    const name = await freeGroupName(tx, tenantId, entry.spec.nameLabel, product.name, group?.id);
    let existing: ModifierOption[] = [];
    if (!group) {
      const created = await tx.modifierGroup.create({ data: { tenantId, name, minSelect: entry.minSelect, maxSelect: entry.maxSelect } });
      group = { ...created, options: [], products: [] };
    } else {
      existing = group.options;
      if (group.name !== name || group.minSelect !== entry.minSelect || group.maxSelect !== entry.maxSelect || !group.active) await tx.modifierGroup.update({ where: { id: group.id }, data: { name, minSelect: entry.minSelect, maxSelect: entry.maxSelect, active: true } });
    }
    if (!linked.has(group.id)) { await tx.productModifierGroup.create({ data: { productId: product.id, groupId: group.id } }); linked.add(group.id); }
    await reconcileOptions(tx, group.id, existing, entry.options);
    groups[entry.role] = group.id;
    if (entry.role === 'size') for (const row of await tx.modifierOption.findMany({ where: { groupId: group.id, active: true }, select: { id: true, name: true } })) {
      const ml = model.sizes.find(size => normalizeName(size.name) === normalizeName(row.name))?.ml;
      if (ml) sizeMl[row.id] = ml;
    }
  }
  const config: ModelConfig = { version: 1, type: model.type, groups, sizeMl };
  await tx.product.update({ where: { id: product.id }, data: { modelConfig: config as unknown as Prisma.InputJsonValue } });

  // Ficha técnica: the same Recipe the stock module consumes when the order starts preparing.
  if (model.recipe === null || model.recipe?.ingredients.length === 0) await tx.recipe.deleteMany({ where: { productId: product.id, tenantId } });
  else if (model.recipe) {
    const saved = await tx.recipe.upsert({ where: { productId: product.id }, create: { tenantId, productId: product.id, yield: model.recipe.yield, notes: model.recipe.notes }, update: { yield: model.recipe.yield, notes: model.recipe.notes } });
    await tx.recipeIngredient.deleteMany({ where: { recipeId: saved.id } });
    await tx.recipeIngredient.createMany({ data: model.recipe.ingredients.map(line => ({ recipeId: saved.id, ingredientId: line.ingredientId, quantity: line.quantity })) });
  }

  // Desired margin on cost: the one the price-formation module (Custos e margens) reads for this product.
  if (model.marginPercent !== undefined) {
    const current = await tx.productPricing.findUnique({ where: { productId: product.id }, select: { marginPercent: true } });
    if ((current?.marginPercent?.toNumber() ?? null) !== model.marginPercent) {
      if (model.marginPercent === null) await tx.productPricing.updateMany({ where: { productId: product.id, tenantId }, data: { marginPercent: null } });
      else await tx.productPricing.upsert({ where: { productId: product.id }, create: { tenantId, productId: product.id, marginPercent: model.marginPercent }, update: { marginPercent: model.marginPercent } });
      await tx.auditLog.create({ data: { tenantId, actorUserId, action: 'PRODUCT_PRICING_UPDATED', entityType: 'Product', entityId: product.id, metadata: { marginPercent: model.marginPercent, source: 'product-model' } } });
    }
  }
}

const optionView = (row: ModifierOption) => ({ id: row.id, name: row.name, price: row.price.toFixed(2), sectorId: row.sectorId, ingredientId: row.ingredientId, ingredientQuantity: row.ingredientQuantity?.toString() ?? null });

// The model as the form needs it to be reopened: sizes with their FINAL price (product price + difference), the other groups, the recipe and the margin.
export async function loadProductModel(db: Tx, product: Product, view: { recipe: boolean; margin: boolean }) {
  if (!isModelKey(product.modelKey)) return null;
  const key = product.modelKey; const config = readModelConfig(product.modelConfig);
  const ids = Object.values(config.groups);
  const rows = ids.length > 0 ? await db.modifierGroup.findMany({ where: { id: { in: ids }, tenantId: product.tenantId, active: true, products: { some: { productId: product.id } } }, include: { options: { where: { active: true }, orderBy: { name: 'asc' } } } }) : [];
  const byRole = new Map(Object.keys(MODEL_GROUPS[key]).map(role => [role, rows.find(group => group.id === config.groups[role])]));
  const sizes = (byRole.get('size')?.options ?? []).map(row => ({ ...optionView(row), price: product.price.add(row.price).toFixed(2), ml: config.sizeMl[row.id] ?? mlFromName(row.name) }))
    .sort((a, b) => Number(a.price) - Number(b.price) || a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
  const groups = Object.fromEntries([...byRole].filter(([role, group]) => role !== 'size' && group && group.options.length > 0).map(([role, group]) => [role, { id: group!.id, name: group!.name, minSelect: group!.minSelect, maxSelect: group!.maxSelect, options: group!.options.map(optionView) }]));
  const recipe = view.recipe ? await db.recipe.findFirst({ where: { productId: product.id, tenantId: product.tenantId }, include: { ingredients: { include: { ingredient: { select: { id: true, name: true, unitOfMeasure: true, averageCost: true, active: true } } }, orderBy: { ingredient: { name: 'asc' } } } } }) : null;
  const pricing = view.margin ? await db.productPricing.findUnique({ where: { productId: product.id }, select: { marginPercent: true } }) : undefined;
  return {
    key, label: MODEL_LABELS[key], config: { type: config.type }, sizes, groups,
    recipe: recipe ? { yield: recipe.yield.toString(), notes: recipe.notes, ingredients: recipe.ingredients.map(line => ({ ingredientId: line.ingredientId, quantity: line.quantity.toString(), ingredient: line.ingredient })) } : null,
    ...(view.margin ? { pricing: { marginPercent: pricing?.marginPercent?.toNumber() ?? null } } : {}),
  };
}
