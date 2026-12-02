// Product models (pastel, açaí) on the web: what each model asks for, the state of its form, the math behind sizes and recipe cost, the validation in
// Portuguese and the payload of POST /products/models/:key and PUT /products/:id/model (see apps/api/src/lib/product-models.ts for the rules the server enforces).

export type ModelKey = 'pastel' | 'acai';
export const isModelKey = (value: unknown): value is ModelKey => value === 'pastel' || value === 'acai';
export const modelBadge = (key: ModelKey) => (key === 'pastel' ? 'Pastel' : 'Açaí');

export type SectionDef = {
  role: string; title: string; itemLabel: string; hint: string; required: boolean; minSelect: number; maxSelect: number;
  priceLabel: string; presets: string[]; customLabel: string; requiredMessage: string;
};
export type ModelDef = {
  key: ModelKey; label: string; usesMl: boolean; types: string[]; sizeHint: string;
  sizeDefaults: { name: string; ml: string }[]; sizePresets: { name: string; ml: string }[]; sections: SectionDef[];
};

const EXTRA_PRICE = 'Preço adicional (R$)';
const optional = (role: string, title: string, itemLabel: string, hint: string, presets: string[], maxSelect: number, customLabel: string): SectionDef => (
  { role, title, itemLabel, hint, required: false, minSelect: 0, maxSelect, priceLabel: EXTRA_PRICE, presets, customLabel, requiredMessage: '' }
);
export const OTHER_TYPE = 'Outro (personalizado)';

export const MODEL_DEFINITIONS: Record<ModelKey, ModelDef> = {
  pastel: {
    key: 'pastel', label: 'Modelo de pastel', usesMl: false,
    types: ['Tradicional (frito)', 'Assado (forno)', 'Mini pastel', 'Pastel doce', 'Pastel de feira (gigante)', 'Vegano', OTHER_TYPE],
    sizeHint: 'Informe o preço final de cada tamanho do pastel.',
    sizeDefaults: [{ name: 'Pequeno', ml: '' }, { name: 'Médio', ml: '' }, { name: 'Grande', ml: '' }],
    sizePresets: [{ name: 'Mini', ml: '' }, { name: 'Pequeno', ml: '' }, { name: 'Médio', ml: '' }, { name: 'Grande', ml: '' }, { name: 'Gigante', ml: '' }],
    sections: [
      { role: 'flavor', title: 'Sabores', itemLabel: 'sabor', hint: 'O cliente escolhe o sabor ao pedir. O preço é a diferença sobre o preço do tamanho (deixe 0 para o mesmo preço).', required: true, minSelect: 1, maxSelect: 1,
        priceLabel: 'Diferença de preço (R$)', presets: ['Carne', 'Queijo', 'Frango', 'Frango com catupiry', 'Pizza', 'Calabresa', 'Carne com queijo'], customLabel: 'Outro sabor', requiredMessage: 'Cadastre ao menos um sabor.' },
      optional('filling', 'Recheios', 'recheio', 'Recheios que o cliente pode acrescentar ao pastel, cada um com seu preço.', ['Catupiry', 'Cheddar', 'Queijo extra', 'Bacon', 'Calabresa', 'Milho'], 3, 'Outro recheio'),
      optional('extra', 'Adicionais e complementos', 'adicional', 'Molhos, acompanhamentos e extras cobrados à parte, cada um com seu preço.', ['Molho de pimenta', 'Vinagrete', 'Maionese temperada', 'Ovo', 'Borda recheada'], 5, 'Outro adicional'),
    ],
  },
  acai: {
    key: 'acai', label: 'Modelo de açaí', usesMl: true, types: [],
    sizeHint: 'Informe o tamanho em ml e o preço final de cada copo. Crie quantos tamanhos quiser, inclusive personalizados.',
    sizeDefaults: [{ name: '', ml: '300' }, { name: '', ml: '400' }, { name: '', ml: '500' }, { name: '', ml: '700' }],
    sizePresets: [{ name: '', ml: '200' }, { name: '', ml: '300' }, { name: '', ml: '400' }, { name: '', ml: '500' }, { name: '', ml: '700' }, { name: '', ml: '1000' }],
    sections: [
      { role: 'base', title: 'Base de açaí', itemLabel: 'base', hint: 'A base que o cliente escolhe. O preço é a diferença sobre o preço do tamanho (deixe 0 para o mesmo preço).', required: true, minSelect: 1, maxSelect: 1,
        priceLabel: 'Diferença de preço (R$)', presets: ['Açaí tradicional', 'Açaí zero', 'Açaí com guaraná', 'Açaí com cupuaçu'], customLabel: 'Outra base', requiredMessage: 'Cadastre ao menos uma base de açaí.' },
      optional('complement', 'Complementos', 'complemento', 'Acompanhamentos do copo, cada um com seu preço.', ['Granola', 'Leite em pó', 'Paçoca', 'Amendoim', 'Aveia', 'Coco ralado'], 5, 'Outro complemento'),
      optional('fruit', 'Frutas', 'fruta', 'Frutas que o cliente pode acrescentar, cada uma com seu preço.', ['Banana', 'Morango', 'Kiwi', 'Manga', 'Uva'], 3, 'Outra fruta'),
      optional('topping', 'Coberturas', 'cobertura', 'Caldas e coberturas, cada uma com seu preço.', ['Leite condensado', 'Calda de chocolate', 'Calda de morango', 'Mel'], 3, 'Outra cobertura'),
      optional('cream', 'Cremes', 'creme', 'Cremes que o cliente pode acrescentar, cada um com seu preço.', ['Creme de ninho', 'Creme de avelã', 'Creme de cupuaçu', 'Creme de maracujá'], 2, 'Outro creme'),
      optional('extra', 'Adicionais', 'adicional', 'Extras cobrados à parte, cada um com seu preço.', ['Chantilly', 'Chocolate granulado', 'Bis', 'Gotas de chocolate'], 5, 'Outro adicional'),
    ],
  },
};

// ---- form state ----
export type OptionRow = { key: string; name: string; price: string; sectorId: string; ingredientId: string; ingredientQuantity: string };
export type SizeRow = OptionRow & { ml: string };
export type GroupForm = { minSelect: string; maxSelect: string; options: OptionRow[] };
export type RecipeLine = { key: string; ingredientId: string; quantity: string; label?: string };
export type ModelForm = {
  type: string; customType: string; sizes: SizeRow[]; groups: Record<string, GroupForm>;
  recipeYield: string; recipeNotes: string; recipeLines: RecipeLine[]; margin: string;
  // Base price the server had when the form was opened (null for a new product): lets the sizes follow a price changed elsewhere meanwhile.
  serverBase: number | null;
};
export type IngredientOption = { id: string; name: string; unitOfMeasure: string; averageCost?: string | number | null; active?: boolean };

let counter = 0;
export const newRowKey = () => `row-${++counter}`;
export const blankOption = (name = ''): OptionRow => ({ key: newRowKey(), name, price: '', sectorId: '', ingredientId: '', ingredientQuantity: '' });
export const blankSize = (name = '', ml = ''): SizeRow => ({ ...blankOption(name), ml });
export const blankRecipeLine = (): RecipeLine => ({ key: newRowKey(), ingredientId: '', quantity: '' });

// Loads everything the model needs as soon as it is chosen: the default sizes, each group with its limits and the recipe skeleton.
export function emptyModelForm(key: ModelKey): ModelForm {
  const def = MODEL_DEFINITIONS[key];
  return {
    type: def.types[0] ?? '', customType: '', sizes: def.sizeDefaults.map(size => blankSize(size.name, size.ml)),
    groups: Object.fromEntries(def.sections.map(section => [section.role, { minSelect: String(section.minSelect), maxSelect: String(section.maxSelect), options: [] }])),
    recipeYield: '1', recipeNotes: '', recipeLines: [], margin: '', serverBase: null,
  };
}

// The product price can be changed outside this form (Custos e margens, bulk price tools); sizes are billed as differences, so their final prices move with it.
export function followBasePrice(form: ModelForm, newBase: number): ModelForm {
  if (form.serverBase === null || !Number.isFinite(newBase) || cents(newBase) === cents(form.serverBase)) return form;
  const shift = cents(newBase) - cents(form.serverBase);
  return { ...form, serverBase: newBase, sizes: form.sizes.map(row => { const price = moneyOf(row.price); return price === null ? row : { ...row, price: ((cents(price) + shift) / 100).toFixed(2) }; }) };
}

// ---- numbers ----
export function moneyOf(text: string): number | null {
  const clean = text.trim().replace(',', '.');
  return /^\d{1,10}(\.\d{1,2})?$/.test(clean) ? Number(clean) : null;
}
export function quantityOf(text: string): number | null {
  const clean = text.trim().replace(',', '.');
  if (!/^\d{1,8}(\.\d{1,3})?$/.test(clean)) return null;
  const value = Number(clean);
  return value > 0 ? value : null;
}
const wholeOf = (text: string) => (/^\d{1,6}$/.test(text.trim()) ? Number(text) : null);
const optionPrice = (text: string) => (text.trim() === '' ? 0 : moneyOf(text));
const cents = (value: number) => Math.round(value * 100);

// The product is sold "a partir de" its cheapest size; every size is billed as the difference to it (what the server stores as the option price).
export function sizeDifferences(finalPrices: number[]) {
  const base = finalPrices.length ? Math.min(...finalPrices) : 0;
  return { base, differences: finalPrices.map(price => (cents(price) - cents(base)) / 100) };
}
export const sizeLabelOf = (row: Pick<SizeRow, 'name' | 'ml'>) => row.name.trim() || (wholeOf(row.ml) ? `${wholeOf(row.ml)} ml` : '');
const filledSizes = (form: ModelForm) => form.sizes.filter(row => sizeLabelOf(row) !== '' || row.price.trim() !== '');
// Sizes as the customer will see them: final price and the extra charged over the cheapest size.
export function sizePreview(form: ModelForm) {
  const rows = filledSizes(form).map(row => ({ label: sizeLabelOf(row) || 'Tamanho sem nome', price: moneyOf(row.price) }));
  const valid = rows.filter((row): row is { label: string; price: number } => row.price !== null);
  const { base, differences } = sizeDifferences(valid.map(row => row.price));
  return { base: valid.length ? base : null, rows: valid.map((row, index) => ({ ...row, difference: differences[index] })) };
}
export const modelBasePrice = (form: ModelForm) => sizePreview(form).base;

// Price that leaves the wanted profit over the cost (margin on cost, like the price-formation module); null without cost.
export function suggestedPrice(cost: number, marginPercent: number) {
  return cost > 0 && marginPercent >= 0 ? Math.round(cost * (1 + marginPercent / 100) * 100) / 100 : null;
}

// Cost of the recipe per portion from the average cost of each ingredient (the same figure the profit module shows); `complete` is false while any ingredient has no cost.
export function recipeCost(form: Pick<ModelForm, 'recipeLines' | 'recipeYield'>, ingredients: IngredientOption[]) {
  const byId = new Map(ingredients.map(item => [item.id, item]));
  const lines = form.recipeLines.filter(line => line.ingredientId);
  let total = 0; const missing: string[] = [];
  for (const line of lines) {
    const ingredient = byId.get(line.ingredientId); const unitCost = Number(ingredient?.averageCost ?? 0);
    if (!(unitCost > 0)) missing.push(ingredient?.name ?? line.label ?? 'Ingrediente');
    total += (quantityOf(line.quantity) ?? 0) * unitCost;
  }
  const portions = Number(form.recipeYield.replace(',', '.'));
  const perPortion = lines.length > 0 && portions > 0 ? Math.round((total / portions) * 100) / 100 : null;
  return { total: Math.round(total * 100) / 100, perPortion, missing, complete: lines.length > 0 && missing.length === 0 && perPortion !== null };
}

// ---- validation ----
export type ModelIssue = { tab: 'model' | 'recipe'; message: string };
const repeated = (names: string[]) => new Set(names.map(name => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR'))).size !== names.length;
function stockLinkIssue(row: OptionRow, what: string): string | null {
  if (row.ingredientId && quantityOf(row.ingredientQuantity) === null) return `Informe a quantidade de estoque de ${what} (maior que zero, até 3 casas decimais).`;
  if (!row.ingredientId && row.ingredientQuantity.trim() !== '') return `Escolha o ingrediente do estoque de ${what} ou limpe a quantidade.`;
  return null;
}

export function validateModelForm(key: ModelKey, form: ModelForm): ModelIssue | null {
  const def = MODEL_DEFINITIONS[key]; const fail = (tab: ModelIssue['tab'], message: string): ModelIssue => ({ tab, message });
  const sizes = filledSizes(form);
  if (sizes.length === 0) return fail('model', 'Cadastre ao menos um tamanho com preço.');
  for (const row of sizes) {
    const label = sizeLabelOf(row);
    if (def.usesMl && wholeOf(row.ml) === null) return fail('model', 'Informe o tamanho em ml de cada tamanho do açaí (número inteiro).');
    if (!label) return fail('model', 'Informe o nome de cada tamanho.');
    if (moneyOf(row.price) === null) return fail('model', `Informe o preço final do tamanho ${label} (até duas casas decimais).`);
    const link = stockLinkIssue(row, `o tamanho ${label}`); if (link) return fail('model', link);
  }
  if (repeated(sizes.map(sizeLabelOf))) return fail('model', 'Existem tamanhos repetidos. Cada tamanho precisa de um nome diferente.');
  if (key === 'pastel' && form.type === OTHER_TYPE && form.customType.trim() === '') return fail('model', 'Informe o tipo de pastel personalizado.');
  for (const section of def.sections) {
    const group = form.groups[section.role] ?? { minSelect: '0', maxSelect: '1', options: [] };
    for (const row of group.options) {
      const used = row.price.trim() !== '' || row.ingredientId || row.sectorId;
      if (!row.name.trim() && used) return fail('model', `Informe o nome de cada ${section.itemLabel} em "${section.title}".`);
    }
    const options = group.options.filter(row => row.name.trim() !== '');
    if (section.required && options.length === 0) return fail('model', section.requiredMessage);
    for (const row of options) {
      if (optionPrice(row.price) === null) return fail('model', `Informe um preço válido para "${row.name.trim()}" em "${section.title}" (até duas casas decimais).`);
      const link = stockLinkIssue(row, `"${row.name.trim()}"`); if (link) return fail('model', link);
    }
    if (repeated(options.map(row => row.name))) return fail('model', `Em "${section.title}" existem opções com o mesmo nome.`);
    if (options.length > 0) {
      const min = wholeOf(group.minSelect); const max = wholeOf(group.maxSelect);
      if (min === null || max === null || max < 1 || max > 50) return fail('model', `Em "${section.title}" informe o mínimo e o máximo de escolhas (o máximo vai de 1 a 50).`);
      if (min > max) return fail('model', `Em "${section.title}" o mínimo de escolhas não pode ser maior que o máximo.`);
      if (section.required && min < 1) return fail('model', `"${section.title}" é obrigatório: o mínimo de escolhas deve ser pelo menos 1.`);
    }
  }
  const margin = form.margin.trim();
  if (margin !== '' && !(Number(margin.replace(',', '.')) >= 0 && Number(margin.replace(',', '.')) <= 1000)) return fail('recipe', 'A margem de lucro deve estar entre 0 e 1000%.');
  const lines = form.recipeLines.filter(line => line.ingredientId || line.quantity.trim() !== '');
  if (lines.length > 0 && !(Number(form.recipeYield.replace(',', '.')) > 0)) return fail('recipe', 'Informe o rendimento da ficha técnica (maior que zero).');
  for (const line of lines) {
    if (!line.ingredientId) return fail('recipe', 'Escolha o ingrediente de cada linha da ficha técnica.');
    if (quantityOf(line.quantity) === null) return fail('recipe', 'Informe a quantidade de cada ingrediente da ficha técnica (maior que zero, até 3 casas decimais).');
  }
  if (new Set(lines.map(line => line.ingredientId)).size !== lines.length) return fail('recipe', 'Há ingredientes repetidos na ficha técnica. Some as quantidades em uma única linha.');
  return null;
}

// ---- payload ----
const stockLink = (row: OptionRow) => ({ sectorId: row.sectorId || null, ingredientId: row.ingredientId || null, ingredientQuantity: row.ingredientId ? quantityOf(row.ingredientQuantity) : null });
export const modelTypeOf = (form: ModelForm) => (form.type === OTHER_TYPE ? form.customType.trim() : form.type) || null;

// `product` is the plain product body of the form (the server takes the price from the sizes). A blank margin goes back to the company default.
export function buildModelPayload(key: ModelKey, form: ModelForm, product: Record<string, unknown>) {
  const def = MODEL_DEFINITIONS[key];
  const groups = Object.fromEntries(def.sections.map(section => {
    const group = form.groups[section.role]; const options = (group?.options ?? []).filter(row => row.name.trim() !== '');
    return [section.role, { minSelect: wholeOf(group?.minSelect ?? '') ?? section.minSelect, maxSelect: wholeOf(group?.maxSelect ?? '') ?? section.maxSelect, options: options.map(row => ({ name: row.name.trim(), price: optionPrice(row.price) ?? 0, ...stockLink(row) })) }];
  }));
  const lines = form.recipeLines.filter(line => line.ingredientId);
  const { price: _price, ...rest } = product;
  return {
    product: rest,
    model: {
      config: key === 'pastel' ? { type: modelTypeOf(form) } : undefined,
      sizes: filledSizes(form).map(row => {
        const ml = def.usesMl ? wholeOf(row.ml) : null; const name = row.name.trim();
        return { name: name && name !== `${ml} ml` ? name : undefined, ml, price: moneyOf(row.price) ?? 0, ...stockLink(row) };
      }),
      groups,
      recipe: lines.length > 0 ? { yield: Number(form.recipeYield.replace(',', '.')), notes: form.recipeNotes.trim() || null, ingredients: lines.map(line => ({ ingredientId: line.ingredientId, quantity: quantityOf(line.quantity) ?? 0 })) } : null,
      pricing: { marginPercent: form.margin.trim() === '' ? null : Number(form.margin.replace(',', '.')) },
    },
  };
}

// ---- reopening a saved model (response of GET /products/:id/model) ----
type StateOption = { id: string; name: string; price: string | number; sectorId: string | null; ingredientId: string | null; ingredientQuantity: string | number | null };
export type ModelState = {
  key: ModelKey; product: { price: string | number }; config: { type: string | null }; sizes: (StateOption & { ml: number | null })[];
  groups: Record<string, { id: string; name: string; minSelect: number; maxSelect: number; options: StateOption[] }>;
  recipe: { yield: string | number; notes: string | null; ingredients: { ingredientId: string; quantity: string | number; ingredient?: { name: string; unitOfMeasure: string } }[] } | null;
  pricing?: { marginPercent: number | null };
};
const rowOf = (option: StateOption): OptionRow => ({ key: newRowKey(), name: option.name, price: Number(option.price) === 0 ? '' : String(Number(option.price)), sectorId: option.sectorId ?? '', ingredientId: option.ingredientId ?? '', ingredientQuantity: option.ingredientQuantity === null ? '' : String(Number(option.ingredientQuantity)) });

export function modelFormFromState(key: ModelKey, state: ModelState): ModelForm {
  const def = MODEL_DEFINITIONS[key]; const form = emptyModelForm(key);
  const type = state.config.type ?? '';
  return {
    ...form,
    type: key === 'pastel' ? (def.types.includes(type) ? type : type ? OTHER_TYPE : '') : '', customType: key === 'pastel' && type && !def.types.includes(type) ? type : '',
    sizes: state.sizes.map(size => ({ ...rowOf(size), price: String(Number(size.price)), ml: size.ml ? String(size.ml) : '', name: size.name === `${size.ml} ml` ? '' : size.name })),
    groups: Object.fromEntries(def.sections.map(section => {
      const group = state.groups[section.role];
      return [section.role, group ? { minSelect: String(group.minSelect), maxSelect: String(group.maxSelect), options: group.options.map(rowOf) } : form.groups[section.role]];
    })),
    recipeYield: state.recipe ? String(Number(state.recipe.yield)) : '1', recipeNotes: state.recipe?.notes ?? '',
    recipeLines: (state.recipe?.ingredients ?? []).map(line => ({ key: newRowKey(), ingredientId: line.ingredientId, quantity: String(Number(line.quantity)), label: line.ingredient ? `${line.ingredient.name} (${line.ingredient.unitOfMeasure})` : undefined })),
    margin: state.pricing?.marginPercent == null ? '' : String(state.pricing.marginPercent), serverBase: Number(state.product.price),
  };
}
