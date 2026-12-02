import assert from 'node:assert/strict';
import test from 'node:test';

const web = () => import('./product-models.ts');
// The rules the API enforces: what the form sends must be accepted by them and mean the same thing.
const server = () => import('../../api/src/lib/product-models.ts');
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function fill(form, patch) {
  const next = structuredClone(form);
  if (patch.sizes) next.sizes = patch.sizes.map(([name, ml, price, extra = {}]) => ({ key: `s-${name}${ml}`, name, ml, price, sectorId: '', ingredientId: '', ingredientQuantity: '', ...extra }));
  for (const [role, options] of Object.entries(patch.groups ?? {})) next.groups[role].options = options.map(([name, price = '', extra = {}], index) => ({ key: `${role}-${index}`, name, price, sectorId: '', ingredientId: '', ingredientQuantity: '', ...extra }));
  return Object.assign(next, patch.rest ?? {});
}

test('each model asks for the groups the API stores, with the same limits, and offers the requested starting points', async () => {
  const { MODEL_DEFINITIONS, emptyModelForm, isModelKey, modelBadge } = await web(); const { MODEL_GROUPS, MODEL_KEYS } = await server();
  assert.deepEqual(Object.keys(MODEL_DEFINITIONS).sort(), [...MODEL_KEYS].sort());
  for (const key of MODEL_KEYS) {
    const spec = MODEL_GROUPS[key];
    assert.deepEqual(MODEL_DEFINITIONS[key].sections.map(section => section.role), Object.keys(spec).filter(role => role !== 'size'), key);
    for (const section of MODEL_DEFINITIONS[key].sections) {
      const server = spec[section.role]; const where = `${key}/${section.role}`;
      assert.deepEqual([section.title, section.required, section.minSelect, section.maxSelect, section.requiredMessage], [server.label, server.required, server.minSelect, server.maxSelect, server.requiredMessage ?? ''], where);
      assert.deepEqual([emptyModelForm(key).groups[section.role].minSelect, emptyModelForm(key).groups[section.role].maxSelect], [String(server.minSelect), String(server.maxSelect)], `${where}: limits are loaded as soon as the model is chosen`);
    }
  }
  assert.equal(isModelKey('pastel'), true); assert.equal(isModelKey('acai'), true); assert.equal(isModelKey('pizza'), false); assert.equal(isModelKey(null), false);
  assert.deepEqual([modelBadge('pastel'), modelBadge('acai')], ['Pastel', 'Açaí']);

  const flavors = MODEL_DEFINITIONS.pastel.sections.find(section => section.role === 'flavor');
  for (const flavor of ['Carne', 'Queijo', 'Frango', 'Frango com catupiry', 'Pizza', 'Calabresa', 'Carne com queijo']) assert.ok(flavors.presets.includes(flavor), flavor);
  assert.match(flavors.customLabel, /Outro sabor/, 'custom flavors are allowed');
  assert.deepEqual(MODEL_DEFINITIONS.pastel.sections.map(section => section.title), ['Sabores', 'Recheios', 'Adicionais e complementos']);
  assert.ok(MODEL_DEFINITIONS.pastel.types.length >= 5 && MODEL_DEFINITIONS.pastel.types.includes('Outro (personalizado)'), 'tipo de pastel');
  assert.deepEqual(MODEL_DEFINITIONS.acai.sections.map(section => section.title), ['Base de açaí', 'Complementos', 'Frutas', 'Coberturas', 'Cremes', 'Adicionais']);
  assert.deepEqual(MODEL_DEFINITIONS.acai.sizeDefaults.map(size => size.ml), ['300', '400', '500', '700'], 'açaí starts with 300, 400, 500 and 700 ml');
  assert.ok(MODEL_DEFINITIONS.acai.sizePresets.some(size => size.ml === '1000') && MODEL_DEFINITIONS.acai.usesMl && !MODEL_DEFINITIONS.pastel.usesMl);

  const acai = emptyModelForm('acai');
  assert.deepEqual(acai.sizes.map(size => size.ml), ['300', '400', '500', '700']);
  assert.equal(acai.type, ''); assert.equal(emptyModelForm('pastel').type, 'Tradicional (frito)'); assert.equal(acai.serverBase, null);
  assert.notEqual(emptyModelForm('pastel').sizes[0].key, emptyModelForm('pastel').sizes[0].key, 'every row has its own key');
});

test('sizes are sold "a partir de" the cheapest one: the preview and the difference math use cents, not floats', async () => {
  const { sizeDifferences, sizePreview, modelBasePrice, followBasePrice, emptyModelForm, suggestedPrice, moneyOf, quantityOf, sizeLabelOf } = await web();
  assert.deepEqual(sizeDifferences([25.5, 15, 20]), { base: 15, differences: [10.5, 0, 5] });
  assert.deepEqual(sizeDifferences([0.3, 0.1]).differences, [0.2, 0], 'no float drift');
  assert.deepEqual(sizeDifferences([]), { base: 0, differences: [] });

  const form = fill(emptyModelForm('acai'), { sizes: [['', '300', '15,50'], ['', '500', '21'], ['Barca', '1000', ''], ['', '', ''], ['Copo', '200', 'x']] });
  const preview = sizePreview(form);
  assert.equal(preview.base, 15.5);
  assert.deepEqual(preview.rows, [{ label: '300 ml', price: 15.5, difference: 0 }, { label: '500 ml', price: 21, difference: 5.5 }], 'incomplete rows are left out of the preview');
  assert.equal(modelBasePrice(form), 15.5); assert.equal(modelBasePrice(fill(emptyModelForm('pastel'), { sizes: [] })), null);
  assert.equal(sizeLabelOf({ name: '  ', ml: '700' }), '700 ml'); assert.equal(sizeLabelOf({ name: 'Copinho', ml: '200' }), 'Copinho'); assert.equal(sizeLabelOf({ name: '', ml: 'abc' }), '');

  // The product price was changed elsewhere (price formation, bulk tools): every size follows, keeping its difference.
  const opened = { ...fill(emptyModelForm('acai'), { sizes: [['', '300', '15'], ['', '500', '21'], ['', '700', '']] }), serverBase: 15 };
  const moved = followBasePrice(opened, 16.2);
  assert.deepEqual(moved.sizes.map(size => size.price), ['16.20', '22.20', ''], 'blank prices stay blank');
  assert.equal(moved.serverBase, 16.2);
  assert.equal(followBasePrice(opened, 15), opened, 'nothing changed');
  const fresh = emptyModelForm('acai'); assert.equal(followBasePrice(fresh, 99), fresh, 'a new product has no server price to follow');

  assert.equal(suggestedPrice(10, 80), 18); assert.equal(suggestedPrice(4.5, 33.3), 6); assert.equal(suggestedPrice(0, 50), null); assert.equal(suggestedPrice(10, -1), null);
  assert.equal(moneyOf('12,5'), 12.5); assert.equal(moneyOf('12.555'), null); assert.equal(moneyOf('-1'), null); assert.equal(moneyOf(''), null);
  assert.equal(quantityOf('0,125'), 0.125); assert.equal(quantityOf('0'), null); assert.equal(quantityOf('1.0001'), null);
});

test('the ficha técnica cost comes from the average cost of each ingredient and says when it is incomplete', async () => {
  const { recipeCost } = await web();
  const ingredients = [{ id: 'massa', name: 'Massa', unitOfMeasure: 'un', averageCost: '0.50' }, { id: 'carne', name: 'Carne', unitOfMeasure: 'kg', averageCost: 40 }, { id: 'sal', name: 'Sal', unitOfMeasure: 'kg', averageCost: null }];
  const line = (ingredientId, quantity) => ({ key: ingredientId, ingredientId, quantity });
  assert.deepEqual(recipeCost({ recipeYield: '2', recipeLines: [line('massa', '2'), line('carne', '0,1')] }, ingredients), { total: 5, perPortion: 2.5, missing: [], complete: true });
  const partial = recipeCost({ recipeYield: '1', recipeLines: [line('massa', '1'), line('sal', '0,01'), line('', '3')] }, ingredients);
  assert.deepEqual([partial.perPortion, partial.missing, partial.complete], [0.5, ['Sal'], false]);
  assert.deepEqual(recipeCost({ recipeYield: '1', recipeLines: [] }, ingredients), { total: 0, perPortion: null, missing: [], complete: false });
  assert.equal(recipeCost({ recipeYield: '0', recipeLines: [line('massa', '1')] }, ingredients).perPortion, null);
});

test('the form is validated in Portuguese with the same rules as the server, pointing at the tab that has the problem', async () => {
  const { validateModelForm, emptyModelForm } = await web();
  const ok = patch => fill(emptyModelForm('acai'), { sizes: [['', '300', '15']], groups: { base: [['Açaí tradicional']] }, ...patch });
  assert.equal(validateModelForm('acai', ok()), null);
  const issue = (key, form) => validateModelForm(key, form);
  assert.deepEqual(issue('acai', fill(emptyModelForm('acai'), { sizes: [] })), { tab: 'model', message: 'Cadastre ao menos um tamanho com preço.' });
  assert.equal(issue('acai', ok({ sizes: [['Copo', '', '10']] })).message, 'Informe o tamanho em ml de cada tamanho do açaí (número inteiro).');
  assert.equal(issue('acai', ok({ sizes: [['', '300', '']] })).message, 'Informe o preço final do tamanho 300 ml (até duas casas decimais).');
  assert.equal(issue('acai', ok({ sizes: [['', '300', '10'], ['300 ml', '300', '12']] })).message, 'Existem tamanhos repetidos. Cada tamanho precisa de um nome diferente.');
  assert.equal(issue('pastel', fill(emptyModelForm('pastel'), { sizes: [['', '', '9']], groups: { flavor: [['Carne']] } })).message, 'Informe o nome de cada tamanho.');
  assert.equal(issue('pastel', fill(emptyModelForm('pastel'), { sizes: [['Médio', '', '9']] })).message, 'Cadastre ao menos um sabor.');
  assert.equal(issue('acai', ok({ groups: { base: [] } })).message, 'Cadastre ao menos uma base de açaí.');
  assert.equal(issue('acai', ok({ groups: { base: [['A'], [' a ']] } })).message, 'Em "Base de açaí" existem opções com o mesmo nome.');
  assert.equal(issue('acai', ok({ groups: { base: [['A']], fruit: [['Banana', '1,555']] } })).message, 'Informe um preço válido para "Banana" em "Frutas" (até duas casas decimais).');
  assert.equal(issue('acai', ok({ groups: { base: [['A']], fruit: [['', '2']] } })).message, 'Informe o nome de cada fruta em "Frutas".');
  assert.equal(issue('acai', ok({ groups: { base: [['A']], fruit: [['Banana', '', { ingredientId: 'i1' }]] } })).message, 'Informe a quantidade de estoque de "Banana" (maior que zero, até 3 casas decimais).');
  assert.equal(issue('acai', ok({ groups: { base: [['A']], fruit: [['Banana', '', { ingredientQuantity: '1' }]] } })).message, 'Escolha o ingrediente do estoque de "Banana" ou limpe a quantidade.');
  const limits = (role, min, max, options = [['A']]) => { const form = ok({ groups: { base: [['A']], [role]: options } }); form.groups[role].minSelect = min; form.groups[role].maxSelect = max; return form; };
  assert.equal(issue('acai', limits('fruit', '3', '2')).message, 'Em "Frutas" o mínimo de escolhas não pode ser maior que o máximo.');
  assert.equal(issue('acai', limits('fruit', '0', '51')).message, 'Em "Frutas" informe o mínimo e o máximo de escolhas (o máximo vai de 1 a 50).');
  const base = ok(); base.groups.base.minSelect = '0';
  assert.equal(issue('acai', base).message, '"Base de açaí" é obrigatório: o mínimo de escolhas deve ser pelo menos 1.');
  assert.equal(issue('acai', limits('fruit', '3', '2', [])), null, 'limits only matter when the group has options');
  const custom = fill(emptyModelForm('pastel'), { sizes: [['Médio', '', '9']], groups: { flavor: [['Carne']] }, rest: { type: 'Outro (personalizado)' } });
  assert.equal(issue('pastel', custom).message, 'Informe o tipo de pastel personalizado.');
  assert.equal(issue('pastel', { ...custom, customType: 'Integral' }), null);
  const recipe = (lines, rest = {}) => ok({ rest: { recipeLines: lines.map(([ingredientId, quantity], index) => ({ key: `l${index}`, ingredientId, quantity })), ...rest } });
  assert.deepEqual(issue('acai', recipe([['massa', '0']])), { tab: 'recipe', message: 'Informe a quantidade de cada ingrediente da ficha técnica (maior que zero, até 3 casas decimais).' });
  assert.equal(issue('acai', recipe([['', '2']])).message, 'Escolha o ingrediente de cada linha da ficha técnica.');
  assert.equal(issue('acai', recipe([['massa', '1'], ['massa', '2']])).message, 'Há ingredientes repetidos na ficha técnica. Some as quantidades em uma única linha.');
  assert.equal(issue('acai', recipe([['massa', '1']], { recipeYield: '0' })).message, 'Informe o rendimento da ficha técnica (maior que zero).');
  assert.equal(issue('acai', recipe([], { margin: '1500' })).message, 'A margem de lucro deve estar entre 0 e 1000%.');
  assert.equal(issue('acai', recipe([['massa', '1']], { margin: '45,5' })), null);
});

test('what the form sends is accepted by the API rules and reopens identical (açaí with 4 sizes, every group, stock links, recipe and margin)', async () => {
  const { buildModelPayload, emptyModelForm, modelFormFromState, validateModelForm } = await web(); const { modelInputSchema, resolveModel } = await server();
  const form = fill(emptyModelForm('acai'), {
    sizes: [['', '300', '15', { ingredientId: uuid(1), ingredientQuantity: '0,3' }], ['', '400', '18'], ['', '500', '21'], ['Barca', '700', '27,5', { sectorId: uuid(9) }]],
    groups: {
      base: [['Açaí tradicional'], ['Açaí zero', '2']], complement: [['Granola', '2', { ingredientId: uuid(2), ingredientQuantity: '0.02' }]], fruit: [['Banana', '1,5'], ['Morango', '3']],
      topping: [['Leite condensado', '2', { sectorId: uuid(3) }]], cream: [['Creme de ninho', '4']], extra: [['Paçoca', '2,5']],
    },
    rest: { recipeYield: '1', recipeNotes: ' copo e colher ', recipeLines: [{ key: 'r1', ingredientId: uuid(4), quantity: '1' }], margin: '100' },
  });
  form.groups.fruit.maxSelect = '2';
  assert.equal(validateModelForm('acai', form), null);
  const payload = buildModelPayload('acai', form, { name: 'Açaí Tradicional', price: 0, cost: 6, sectorId: uuid(7), soldByWeight: false });
  assert.equal('price' in payload.product, false, 'the price is not sent: it comes from the sizes');
  assert.equal(payload.product.name, 'Açaí Tradicional');
  assert.deepEqual(payload.model.sizes.map(size => [size.name, size.ml, size.price]), [[undefined, 300, 15], [undefined, 400, 18], [undefined, 500, 21], ['Barca', 700, 27.5]]);
  assert.deepEqual(payload.model.groups.fruit, { minSelect: 0, maxSelect: 2, options: [{ name: 'Banana', price: 1.5, sectorId: null, ingredientId: null, ingredientQuantity: null }, { name: 'Morango', price: 3, sectorId: null, ingredientId: null, ingredientQuantity: null }] });
  assert.equal(payload.model.groups.base.minSelect, 1); assert.deepEqual(payload.model.pricing, { marginPercent: 100 });
  assert.deepEqual(payload.model.recipe, { yield: 1, notes: 'copo e colher', ingredients: [{ ingredientId: uuid(4), quantity: 1 }] });
  assert.equal(payload.model.config, undefined, 'the type belongs to the pastel');

  const parsed = modelInputSchema.safeParse(JSON.parse(JSON.stringify(payload.model)));
  assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
  const resolved = resolveModel('acai', parsed.data);
  assert.ok('model' in resolved, JSON.stringify(resolved));
  const { model } = resolved;
  assert.deepEqual(model.sizes.map(size => [size.name, size.finalPrice.toFixed(2), size.price.toFixed(2)]), [['300 ml', '15.00', '0.00'], ['400 ml', '18.00', '3.00'], ['500 ml', '21.00', '6.00'], ['Barca', '27.50', '12.50']], 'the server bills the difference to the cheapest size');
  assert.equal(model.base.toFixed(2), '15.00');

  // The state the API answers on GET /products/:id/model (sizes with their FINAL price) fills the form back the same way.
  const view = (option, id) => ({ id, name: option.name, price: option.price.toFixed(2), sectorId: option.sectorId, ingredientId: option.ingredientId, ingredientQuantity: option.ingredientQuantity?.toString() ?? null });
  const state = {
    key: 'acai', product: { price: model.base.toFixed(2) }, config: { type: null },
    sizes: model.sizes.map((size, index) => ({ ...view(size, `s${index}`), price: size.finalPrice.toFixed(2), ml: size.ml })),
    groups: Object.fromEntries(model.groups.filter(group => group.options.length > 0).map(group => [group.role, { id: group.role, name: group.role, minSelect: group.minSelect, maxSelect: group.maxSelect, options: group.options.map((option, index) => view(option, `${group.role}${index}`)) }])),
    recipe: { yield: '1', notes: 'copo e colher', ingredients: [{ ingredientId: uuid(4), quantity: '1.000', ingredient: { name: 'Copo', unitOfMeasure: 'un' } }] }, pricing: { marginPercent: 100 },
  };
  const reopened = modelFormFromState('acai', state);
  assert.equal(reopened.serverBase, 15); assert.equal(reopened.margin, '100'); assert.equal(reopened.recipeLines[0].label, 'Copo (un)');
  assert.deepEqual(reopened.sizes.map(size => [size.name, size.ml, size.price]), [['', '300', '15'], ['', '400', '18'], ['', '500', '21'], ['Barca', '700', '27.5']], 'sizes named after their ml are shown by ml only');
  assert.equal(validateModelForm('acai', reopened), null);
  assert.deepEqual(buildModelPayload('acai', reopened, { name: 'Açaí Tradicional', cost: 6, sectorId: uuid(7), soldByWeight: false }).model, payload.model, 'edit → save without touching anything sends exactly what was stored');
});

test('pastel: type, flavors, fillings and extras with their own prices, and a blank margin goes back to the company default', async () => {
  const { buildModelPayload, emptyModelForm, modelFormFromState, modelTypeOf } = await web(); const { modelInputSchema, resolveModel } = await server();
  const form = fill(emptyModelForm('pastel'), {
    sizes: [['Pequeno', '', '10'], ['Médio', '', '14'], ['Grande', '', '18']],
    groups: { flavor: [['Carne'], ['Frango com catupiry', '2'], ['Pizza']], filling: [['Catupiry extra', '3']], extra: [['Bacon', '3'], ['Molho especial', '1,5']] },
    rest: { type: 'Assado (forno)' },
  });
  const payload = buildModelPayload('pastel', form, { name: 'Pastel de Carne', cost: 4.5 });
  assert.deepEqual(payload.model.config, { type: 'Assado (forno)' });
  assert.deepEqual(payload.model.pricing, { marginPercent: null }); assert.equal(payload.model.recipe, null, 'no ingredients = no ficha técnica');
  assert.deepEqual(payload.model.groups.extra.options.map(option => [option.name, option.price]), [['Bacon', 3], ['Molho especial', 1.5]]);
  const resolved = resolveModel('pastel', modelInputSchema.parse(JSON.parse(JSON.stringify(payload.model))));
  assert.ok('model' in resolved, JSON.stringify(resolved));
  assert.equal(resolved.model.type, 'Assado (forno)'); assert.deepEqual(resolved.model.sizes.map(size => size.price.toFixed(2)), ['0.00', '4.00', '8.00']);
  assert.deepEqual(resolved.model.groups.map(group => group.role), ['flavor', 'filling', 'extra']);

  const custom = { ...form, type: 'Outro (personalizado)', customType: ' Integral ' };
  assert.equal(modelTypeOf(custom), 'Integral'); assert.equal(modelTypeOf({ ...form, type: '' }), null);
  const reopened = modelFormFromState('pastel', { key: 'pastel', product: { price: '10.00' }, config: { type: 'Pastel gourmet' }, sizes: [{ id: 'a', name: 'Único', price: '10.00', sectorId: null, ingredientId: null, ingredientQuantity: null, ml: null }], groups: {}, recipe: null, pricing: { marginPercent: null } });
  assert.deepEqual([reopened.type, reopened.customType], ['Outro (personalizado)', 'Pastel gourmet'], 'a type that is not in the list reopens as custom');
  assert.equal(reopened.margin, ''); assert.deepEqual(reopened.groups.flavor.options, []); assert.equal(reopened.groups.flavor.maxSelect, '1');
  const noType = modelFormFromState('pastel', { key: 'pastel', product: { price: '1' }, config: { type: null }, sizes: [], groups: {}, recipe: null });
  assert.equal(noType.type, ''); assert.equal(noType.margin, '', 'profiles without financial access get no margin and keep the field blank');
});
