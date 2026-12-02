import { Prisma } from '@prisma/client';
import { z } from 'zod';

// Product models (pastel, açaí). A model is a product plus the groups a customer chooses from (size, flavor, toppings...), each option with its own price,
// production sector and stock link, a recipe (ficha técnica) and a desired margin. Everything lands on the structures the PDV, QR menu, virtual store,
// KDS, stock and profit reports already read (ModifierGroup/ModifierOption, Recipe, ProductPricing): a model never creates a parallel structure.

export const MODEL_KEYS = ['pastel', 'acai'] as const;
export type ModelKey = (typeof MODEL_KEYS)[number];
export const isModelKey = (value: unknown): value is ModelKey => typeof value === 'string' && (MODEL_KEYS as readonly string[]).includes(value);
export const MODEL_LABELS: Record<ModelKey, string> = { pastel: 'Modelo de pastel', acai: 'Modelo de açaí' };

export type GroupSpec = { label: string; nameLabel: string; required: boolean; minSelect: number; maxSelect: number; requiredMessage?: string };
const size: GroupSpec = { label: 'Tamanhos', nameLabel: 'Tamanho', required: true, minSelect: 1, maxSelect: 1 };
const optional = (label: string, maxSelect: number, nameLabel = label): GroupSpec => ({ label, nameLabel, required: false, minSelect: 0, maxSelect });
// Roles in the order they are processed and shown. `size` is single choice and required; its options carry the price differences between sizes.
export const MODEL_GROUPS: Record<ModelKey, Record<string, GroupSpec>> = {
  pastel: {
    size,
    flavor: { label: 'Sabores', nameLabel: 'Sabores', required: true, minSelect: 1, maxSelect: 1, requiredMessage: 'Cadastre ao menos um sabor.' },
    filling: optional('Recheios', 3),
    extra: optional('Adicionais e complementos', 5, 'Adicionais'),
  },
  acai: {
    size,
    base: { label: 'Base de açaí', nameLabel: 'Base', required: true, minSelect: 1, maxSelect: 1, requiredMessage: 'Cadastre ao menos uma base de açaí.' },
    complement: optional('Complementos', 5),
    fruit: optional('Frutas', 3),
    topping: optional('Coberturas', 3),
    cream: optional('Cremes', 2),
    extra: optional('Adicionais', 5),
  },
};

const MAX_PRICE = 9_999_999_999.99;
const priceField = z.number({ error: 'Informe um preço válido.' }).refine(value => value >= 0, 'O preço não pode ser negativo.').refine(value => value <= MAX_PRICE, 'Preço acima do máximo permitido.').refine(value => new Prisma.Decimal(value).decimalPlaces() <= 2, 'Use no máximo duas casas decimais nos preços.');
const quantityField = z.number({ error: 'Informe uma quantidade válida.' }).positive('A quantidade deve ser maior que zero.').max(99_999_999, 'Quantidade acima do máximo permitido.').refine(value => new Prisma.Decimal(value).decimalPlaces() <= 3, 'Use no máximo três casas decimais nas quantidades.');
const stockLink = { sectorId: z.string().uuid().nullable().optional(), ingredientId: z.string().uuid().nullable().optional(), ingredientQuantity: quantityField.nullable().optional() };
// An option either consumes an ingredient (id + quantity) or neither.
const ingredientPair = (option: { ingredientId?: string | null; ingredientQuantity?: number | null }, ctx: z.RefinementCtx) => {
  if (Boolean(option.ingredientId) !== Boolean(option.ingredientQuantity)) ctx.addIssue({ code: 'custom', message: 'Informe o ingrediente e a quantidade do vínculo com o estoque, ou deixe os dois vazios.' });
};

const optionSchema = z.object({ name: z.string({ error: 'Informe o nome de cada opção.' }).trim().min(1, 'Informe o nome de cada opção.').max(100, 'O nome de uma opção pode ter até 100 caracteres.'), price: priceField.default(0), ...stockLink }).superRefine(ingredientPair);
const sizeSchema = z.object({ name: z.string().trim().max(100, 'O nome de um tamanho pode ter até 100 caracteres.').nullable().optional(), ml: z.number().int('O tamanho em ml deve ser um número inteiro.').min(1, 'O tamanho em ml deve ser maior que zero.').max(100_000, 'Tamanho em ml acima do máximo permitido.').nullable().optional(), price: priceField, ...stockLink }).superRefine(ingredientPair);
const groupSchema = z.object({ minSelect: z.number().int().min(0).max(50).optional(), maxSelect: z.number().int().min(1).max(50).optional(), options: z.array(optionSchema).max(100, 'Use até 100 opções por grupo.') });
const recipeSchema = z.object({ yield: z.number({ error: 'Informe o rendimento da ficha técnica.' }).positive('O rendimento deve ser maior que zero.').max(99_999_999), notes: z.string().trim().max(1000).nullable().optional(), ingredients: z.array(z.object({ ingredientId: z.string().uuid(), quantity: quantityField })).max(100, 'Use até 100 ingredientes na ficha técnica.') });

export const modelInputSchema = z.object({
  config: z.object({ type: z.string().trim().max(40, 'O tipo pode ter até 40 caracteres.').nullable().optional() }).optional(),
  sizes: z.array(sizeSchema).min(1, 'Cadastre ao menos um tamanho com preço.').max(20, 'Use até 20 tamanhos.'),
  groups: z.record(z.string(), groupSchema).optional(),
  // null removes the recipe; omitted leaves it as it is.
  recipe: recipeSchema.nullable().optional(),
  // Desired margin on cost for price formation; null goes back to the company default.
  pricing: z.object({ marginPercent: z.number().min(0, 'A margem não pode ser negativa.').max(1000, 'Margem acima do máximo permitido.').nullable() }).optional(),
});
export type ModelInput = z.infer<typeof modelInputSchema>;

export type ResolvedOption = { name: string; price: Prisma.Decimal; sectorId: string | null; ingredientId: string | null; ingredientQuantity: Prisma.Decimal | null };
export type ResolvedSize = ResolvedOption & { ml: number | null; finalPrice: Prisma.Decimal };
export type ResolvedGroup = { role: string; spec: GroupSpec; minSelect: number; maxSelect: number; options: ResolvedOption[] };
export type ResolvedModel = {
  key: ModelKey; base: Prisma.Decimal; type: string | null; sizes: ResolvedSize[]; groups: ResolvedGroup[];
  recipe?: { yield: Prisma.Decimal; notes: string | null; ingredients: { ingredientId: string; quantity: Prisma.Decimal }[] } | null;
  marginPercent?: number | null;
};

export const normalizeName = (text: string) => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
export const sizeLabel = (size: { name?: string | null; ml?: number | null }) => size.name?.trim() || (size.ml ? `${size.ml} ml` : '');

// The product is sold "a partir de" its cheapest size: that price is the product price and every size is billed as the difference to it.
export function sizeDifferences(finalPrices: Prisma.Decimal.Value[]) {
  const prices = finalPrices.map(price => new Prisma.Decimal(price));
  const base = prices.length ? Prisma.Decimal.min(...prices) : new Prisma.Decimal(0);
  return { base, differences: prices.map(price => price.sub(base)) };
}

const hasDuplicates = (names: string[]) => new Set(names.map(normalizeName)).size !== names.length;
const toOption = (option: { name: string; price?: number; sectorId?: string | null; ingredientId?: string | null; ingredientQuantity?: number | null }, price?: Prisma.Decimal): ResolvedOption => ({
  name: option.name.trim(), price: price ?? new Prisma.Decimal(option.price ?? 0), sectorId: option.sectorId ?? null,
  ingredientId: option.ingredientId ?? null, ingredientQuantity: option.ingredientId && option.ingredientQuantity ? new Prisma.Decimal(option.ingredientQuantity) : null,
});

// Business rules that depend on the model; returns a Portuguese message for the first problem found.
export function resolveModel(key: ModelKey, input: ModelInput): { model: ResolvedModel } | { error: string } {
  const specs = MODEL_GROUPS[key];
  const labeled = input.sizes.map(item => ({ item, name: sizeLabel(item) }));
  for (const { item, name } of labeled) {
    if (key === 'acai' && !item.ml) return { error: 'Informe o tamanho em ml de cada tamanho do açaí.' };
    if (!name) return { error: 'Informe o nome de cada tamanho.' };
  }
  if (hasDuplicates(labeled.map(entry => entry.name))) return { error: 'Existem tamanhos repetidos. Cada tamanho precisa de um nome diferente.' };
  const { base, differences } = sizeDifferences(labeled.map(entry => entry.item.price));
  const sizes: ResolvedSize[] = labeled.map(({ item, name }, index) => ({ ...toOption({ ...item, name }, differences[index]), ml: key === 'acai' ? item.ml ?? null : null, finalPrice: new Prisma.Decimal(item.price) }));

  const given = input.groups ?? {};
  const unknown = Object.keys(given).filter(role => role === 'size' || !Object.hasOwn(specs, role));
  if (unknown.length > 0) return { error: `Grupo não existe neste modelo: ${unknown.join(', ')}.` };
  const groups: ResolvedGroup[] = [];
  for (const [role, spec] of Object.entries(specs)) {
    if (role === 'size') continue;
    const group = given[role]; const options = group?.options ?? [];
    if (hasDuplicates(options.map(option => option.name))) return { error: `Em "${spec.label}" existem opções com o mesmo nome.` };
    if (spec.required && options.length === 0) return { error: spec.requiredMessage ?? `Cadastre ao menos uma opção em "${spec.label}".` };
    const minSelect = group?.minSelect ?? spec.minSelect; const maxSelect = group?.maxSelect ?? Math.max(spec.maxSelect, minSelect);
    if (options.length > 0) {
      if (minSelect > maxSelect) return { error: `Em "${spec.label}" o mínimo de escolhas não pode ser maior que o máximo.` };
      if (spec.required && minSelect < 1) return { error: `"${spec.label}" é obrigatório: o mínimo de escolhas deve ser pelo menos 1.` };
    }
    groups.push({ role, spec, minSelect, maxSelect, options: options.map(option => toOption(option)) });
  }

  let recipe: ResolvedModel['recipe'];
  if (input.recipe === null) recipe = null;
  else if (input.recipe) {
    const ids = input.recipe.ingredients.map(line => line.ingredientId);
    if (new Set(ids).size !== ids.length) return { error: 'Há ingredientes repetidos na ficha técnica. Some as quantidades em uma única linha.' };
    recipe = { yield: new Prisma.Decimal(input.recipe.yield), notes: input.recipe.notes?.trim() || null, ingredients: input.recipe.ingredients.map(line => ({ ingredientId: line.ingredientId, quantity: new Prisma.Decimal(line.quantity) })) };
  }
  return { model: { key, base, type: key === 'pastel' ? input.config?.type?.trim() || null : null, sizes, groups, recipe, marginPercent: input.pricing?.marginPercent } };
}

export const modelSectorIds = (model: ResolvedModel) => [...new Set([...model.sizes, ...model.groups.flatMap(group => group.options)].map(option => option.sectorId).filter((id): id is string => Boolean(id)))];
export const modelIngredientIds = (model: ResolvedModel) => [...new Set([...[...model.sizes, ...model.groups.flatMap(group => group.options)].map(option => option.ingredientId), ...(model.recipe?.ingredients.map(line => line.ingredientId) ?? [])].filter((id): id is string => Boolean(id)))];

// Product-scoped group names are unique per restaurant ("Tamanho — Pastel de carne"); a numeric suffix keeps them apart when two products share a name.
export function modelGroupName(nameLabel: string, productName: string, attempt = 0) {
  const suffix = attempt === 0 ? '' : ` (${attempt + 1})`; const head = `${nameLabel} — `;
  return `${head}${productName.trim().slice(0, Math.max(1, 100 - head.length - suffix.length))}${suffix}`;
}

// What is kept on Product.modelConfig: the model-only attributes and the ids of the groups this product owns (matched on every edit, never by name).
export type ModelConfig = { version: 1; type: string | null; groups: Record<string, string>; sizeMl: Record<string, number> };
export function readModelConfig(value: unknown): ModelConfig {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const entries = (source: unknown) => (source && typeof source === 'object' && !Array.isArray(source) ? Object.entries(source as Record<string, unknown>) : []);
  return {
    version: 1, type: typeof raw.type === 'string' && raw.type ? raw.type : null,
    groups: Object.fromEntries(entries(raw.groups).filter((entry): entry is [string, string] => typeof entry[1] === 'string')),
    sizeMl: Object.fromEntries(entries(raw.sizeMl).filter((entry): entry is [string, number] => typeof entry[1] === 'number')),
  };
}
export const mlFromName = (name: string) => { const match = /^(\d{1,6})\s*ml$/i.exec(name.trim()); return match ? Number(match[1]) : null; };
