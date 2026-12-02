import test from 'node:test';
import assert from 'node:assert/strict';
import { MODEL_GROUPS, mlFromName, modelGroupName, modelIngredientIds, modelInputSchema, modelSectorIds, readModelConfig, resolveModel, sizeDifferences, type ModelInput } from './product-models';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const parse = (input: unknown) => modelInputSchema.parse(input);
const resolve = (key: 'pastel' | 'acai', input: unknown) => resolveModel(key, parse(input));
const errorOf = (result: ReturnType<typeof resolveModel>) => ('error' in result ? result.error : null);

test('sizes are sold "a partir de" the cheapest one and billed as the difference to it', () => {
  const { base, differences } = sizeDifferences([25.5, 15, 20]);
  assert.equal(base.toFixed(2), '15.00');
  assert.deepEqual(differences.map(value => value.toFixed(2)), ['10.50', '0.00', '5.00']);
  assert.equal(sizeDifferences([]).base.toFixed(2), '0.00');
  assert.equal(sizeDifferences([0.1, 0.3]).differences[1].toFixed(2), '0.20', 'no float drift');
});

test('açaí: ml sizes become options with price differences, groups get their defaults and required groups are enforced', () => {
  const resolved = resolve('acai', {
    sizes: [{ ml: 700, price: 27 }, { ml: 300, price: 15 }, { ml: 500, price: 21.5, name: 'Médio 500 ml' }],
    groups: { base: { options: [{ name: 'Açaí tradicional' }, { name: 'Açaí zero', price: 2 }] }, fruit: { options: [{ name: 'Banana', ingredientId: uuid(1), ingredientQuantity: 0.05, sectorId: uuid(2) }] }, topping: { options: [] } },
  });
  assert.ok('model' in resolved, JSON.stringify(resolved));
  const { model } = resolved;
  assert.equal(model.base.toFixed(2), '15.00');
  assert.deepEqual(model.sizes.map(size => [size.name, size.ml, size.price.toFixed(2), size.finalPrice.toFixed(2)]), [['700 ml', 700, '12.00', '27.00'], ['300 ml', 300, '0.00', '15.00'], ['Médio 500 ml', 500, '6.50', '21.50']]);
  const byRole = Object.fromEntries(model.groups.map(group => [group.role, group]));
  assert.deepEqual(Object.keys(byRole), ['base', 'complement', 'fruit', 'topping', 'cream', 'extra']);
  assert.deepEqual([byRole.base.minSelect, byRole.base.maxSelect, byRole.fruit.minSelect, byRole.fruit.maxSelect], [1, 1, 0, 3]);
  assert.equal(byRole.base.options[1].price.toFixed(2), '2.00');
  assert.equal(byRole.fruit.options[0].ingredientQuantity?.toString(), '0.05');
  assert.deepEqual(modelSectorIds(model), [uuid(2)]);
  assert.deepEqual(modelIngredientIds(model), [uuid(1)]);
});

test('model rules answer in Portuguese: required groups, ml, duplicates, limits and unknown roles', () => {
  const sizes = [{ ml: 300, price: 15 }];
  const base = { options: [{ name: 'Tradicional' }] };
  assert.equal(errorOf(resolve('acai', { sizes, groups: {} })), 'Cadastre ao menos uma base de açaí.');
  assert.equal(errorOf(resolve('acai', { sizes: [{ name: 'Copo', price: 10 }], groups: { base } })), 'Informe o tamanho em ml de cada tamanho do açaí.');
  assert.equal(errorOf(resolve('acai', { sizes: [{ ml: 300, price: 15 }, { ml: 300, price: 16 }], groups: { base } })), 'Existem tamanhos repetidos. Cada tamanho precisa de um nome diferente.');
  assert.equal(errorOf(resolve('acai', { sizes, groups: { base: { options: [{ name: 'Granola' }, { name: ' granola ' }] } } })), 'Em "Base de açaí" existem opções com o mesmo nome.');
  assert.equal(errorOf(resolve('acai', { sizes, groups: { base, fruit: { minSelect: 3, maxSelect: 2, options: [{ name: 'Banana' }] } } })), 'Em "Frutas" o mínimo de escolhas não pode ser maior que o máximo.');
  assert.equal(errorOf(resolve('acai', { sizes, groups: { base: { minSelect: 0, options: [{ name: 'Tradicional' }] } } })), '"Base de açaí" é obrigatório: o mínimo de escolhas deve ser pelo menos 1.');
  assert.equal(errorOf(resolve('acai', { sizes, groups: { base, flavor: base } })), 'Grupo não existe neste modelo: flavor.');
  assert.equal(errorOf(resolve('acai', { sizes, groups: { base, size: base } })), 'Grupo não existe neste modelo: size.');
  assert.equal(errorOf(resolve('pastel', { sizes: [{ name: 'Médio', price: 12 }], groups: { filling: base } })), 'Cadastre ao menos um sabor.');
  assert.equal(errorOf(resolve('pastel', { sizes: [{ price: 12 }], groups: { flavor: base } })), 'Informe o nome de cada tamanho.');
  assert.equal(errorOf(resolve('pastel', { sizes: [{ name: 'Médio', price: 12 }], groups: { flavor: base }, recipe: { yield: 1, ingredients: [{ ingredientId: uuid(1), quantity: 1 }, { ingredientId: uuid(1), quantity: 2 }] } })), 'Há ingredientes repetidos na ficha técnica. Some as quantidades em uma única linha.');
});

test('pastel: type and recipe are resolved, ml is ignored and a missing recipe is left alone', () => {
  const input = { config: { type: ' Forno ' }, sizes: [{ name: 'Médio', ml: 300, price: 12 }], groups: { flavor: { options: [{ name: 'Carne' }, { name: 'Frango com catupiry', price: 1.5 }] } }, pricing: { marginPercent: null } };
  const withoutRecipe = resolve('pastel', input);
  assert.ok('model' in withoutRecipe);
  assert.equal(withoutRecipe.model.type, 'Forno');
  assert.equal(withoutRecipe.model.sizes[0].ml, null);
  assert.equal(withoutRecipe.model.recipe, undefined);
  assert.equal(withoutRecipe.model.marginPercent, null);
  assert.deepEqual(Object.keys(MODEL_GROUPS.pastel), ['size', 'flavor', 'filling', 'extra']);
  const removed = resolve('pastel', { ...input, recipe: null });
  assert.ok('model' in removed); assert.equal(removed.model.recipe, null);
  const full = resolve('pastel', { ...input, recipe: { yield: 2, notes: ' massa ', ingredients: [{ ingredientId: uuid(5), quantity: 0.25 }] } });
  assert.ok('model' in full); assert.equal(full.model.recipe?.yield.toString(), '2'); assert.equal(full.model.recipe?.notes, 'massa');
  const acai = resolve('acai', { sizes: [{ ml: 300, price: 1 }], groups: { base: { options: [{ name: 'A' }] } }, config: { type: 'Forno' } });
  assert.ok('model' in acai); assert.equal(acai.model.type, null, 'type belongs to the pastel');
});

test('payload validation: prices, quantities and stock links', () => {
  const issue = (input: unknown) => modelInputSchema.safeParse(input).error?.issues[0]?.message;
  assert.equal(issue({ sizes: [] }), 'Cadastre ao menos um tamanho com preço.');
  assert.equal(issue({ sizes: [{ ml: 300, price: -1 }] }), 'O preço não pode ser negativo.');
  assert.equal(issue({ sizes: [{ ml: 300, price: 10.005 }] }), 'Use no máximo duas casas decimais nos preços.');
  assert.equal(issue({ sizes: [{ ml: 0, price: 10 }] }), 'O tamanho em ml deve ser maior que zero.');
  assert.equal(issue({ sizes: [{ ml: 300, price: 10 }], groups: { fruit: { options: [{ name: 'Banana', ingredientId: uuid(1) }] } } }), 'Informe o ingrediente e a quantidade do vínculo com o estoque, ou deixe os dois vazios.');
  assert.equal(issue({ sizes: [{ ml: 300, price: 10 }], groups: { fruit: { options: [{ name: 'Banana', ingredientQuantity: 1 }] } } }), 'Informe o ingrediente e a quantidade do vínculo com o estoque, ou deixe os dois vazios.');
  assert.equal(issue({ sizes: [{ ml: 300, price: 10 }], groups: { fruit: { options: [{ name: '  ' }] } } }), 'Informe o nome de cada opção.');
  assert.equal(issue({ sizes: [{ ml: 300, price: 10 }], groups: { fruit: { options: [{ name: 'Banana', price: 1, ingredientId: uuid(1), ingredientQuantity: 0.0001 }] } } }), 'Use no máximo três casas decimais nas quantidades.');
  assert.equal(issue({ sizes: [{ ml: 300, price: 10 }], pricing: { marginPercent: -5 } }), 'A margem não pode ser negativa.');
  const minimal: ModelInput = parse({ sizes: [{ ml: 300, price: 10 }] });
  assert.equal(minimal.groups, undefined);
});

test('group names stay readable, unique per product and within 100 characters', () => {
  assert.equal(modelGroupName('Tamanho', ' Pastel de Carne '), 'Tamanho — Pastel de Carne');
  assert.equal(modelGroupName('Tamanho', 'Pastel de Carne', 1), 'Tamanho — Pastel de Carne (2)');
  const long = modelGroupName('Adicionais', 'x'.repeat(160), 11);
  assert.equal(long.length, 100); assert.ok(long.endsWith(' (12)'));
});

test('the stored model config is read defensively and sizes in ml are recognised by name', () => {
  assert.deepEqual(readModelConfig(null), { version: 1, type: null, groups: {}, sizeMl: {} });
  assert.deepEqual(readModelConfig({ type: 'Forno', groups: { size: 'g1', bad: 5 }, sizeMl: { o1: 300, o2: 'x' } }), { version: 1, type: 'Forno', groups: { size: 'g1' }, sizeMl: { o1: 300 } });
  assert.deepEqual(readModelConfig(['x']), { version: 1, type: null, groups: {}, sizeMl: {} });
  assert.equal(mlFromName('500 ml'), 500); assert.equal(mlFromName('500ML'), 500); assert.equal(mlFromName('Barca 1 L'), null);
});
