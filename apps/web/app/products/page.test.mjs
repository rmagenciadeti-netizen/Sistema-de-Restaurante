import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function elements(node, predicate) {
  if (Array.isArray(node)) return node.flatMap(child => elements(child, predicate));
  if (!React.isValidElement(node)) return [];
  return [...(predicate(node) ? [node] : []), ...elements(node.props.children, predicate)];
}

test('pickup ticket includes only configured top-level products', async () => {
  const { PickupTicket, pickupTicketItems } = await import('../../components/order-receipt.tsx');
  const order = { id: 'o', code: 'P-1', channel: 'POS', status: 'OPEN', total: 10, createdAt: '2026-01-01T00:00:00Z', items: [
    { id: '1', quantity: '0.5', product: { name: 'Pizza', pickupTicket: true } },
    { id: '2', quantity: 1, product: { name: 'Bebida', pickupTicket: false } },
    { id: '3', quantity: 1, parentItemId: '1', product: { name: 'Componente', pickupTicket: true } },
    { id: '4', quantity: 1, status: 'CANCELLED', product: { name: 'Item cancelado', pickupTicket: true } },
  ] };
  assert.deepEqual(pickupTicketItems(order).map(item => item.id), ['1']);
  const html = renderToStaticMarkup(React.createElement(PickupTicket, { order }));
  assert.match(html, /Ticket de retirada/);
  assert.match(html, /0\.5× Pizza/);
  assert.doesNotMatch(html, /Bebida|Componente|Item cancelado/);
});

test('quantity accepts decimal comma only when fractional quantities are enabled', async () => {
  const { parseQuantity } = await import('../../lib/quantity.ts');
  assert.equal(parseQuantity('0,375', true, 20), 0.375);
  assert.equal(parseQuantity('0,375', false, 20), null);
  for (const value of ['', '0', '0,', '0,0001', '21', '-1', '1e2']) assert.equal(parseQuantity(value, true, 20), null);
  assert.equal(parseQuantity('20', false, 20), 20);
});

test('catalog search filters products without changing their stock links', async t => {
  const state = [];
  let cursor = 0, mounted = false;
  t.mock.method(React, 'useState', initial => {
    const index = cursor++;
    if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
    return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
  });
  t.mock.method(React, 'useEffect', effect => { if (!mounted) { mounted = true; effect(); } });
  t.mock.method(globalThis, 'fetch', async url => {
    if (String(url).endsWith('/settings')) return new Response(JSON.stringify({ settings: { products: { defaultMarginPercent: 18 } } }));
    const items = String(url).includes('/products?')
      ? [{ id: 'a', name: 'Hambúrguer', code: 'H01', price: 20, active: true, sector: { name: 'Cozinha' } }, { id: 'b', name: 'Suco', code: 'B02', price: 8, active: true }]
      : [];
    return new Response(JSON.stringify({ items, total: items.length }), { headers: { 'Content-Type': 'application/json' } });
  });
  const { default: ProductsPage } = await import('./page.tsx');
  const render = () => { cursor = 0; return ProductsPage(); };
  render();
  await new Promise(resolve => setImmediate(resolve));
  let tree = render();
  elements(tree, element => element.props.label === 'Pesquisar nesta página')[0].props.onChange({ target: { value: 'cozinha' } });
  tree = render();
  const links = elements(tree, element => typeof element.props.href === 'string' && element.props.href.startsWith('/inventory?productId='));
  assert.deepEqual(links.map(link => link.props.href), ['/inventory?productId=a#ficha-tecnica']);
  assert.equal(elements(tree, element => element.props.label === 'Margem que quero ganhar (%)')[0].props.value, '18');
});

test('bulk prices validate, show conflicts and submit the selected prices', async t => {
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { confirm: () => true } });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
    t.after(() => previousWindow ? Object.defineProperty(globalThis, 'window', previousWindow) : delete globalThis.window);
    t.after(() => previousStorage ? Object.defineProperty(globalThis, 'localStorage', previousStorage) : delete globalThis.localStorage);
    const state = [];
    let cursor = 0, mounted = false;
    t.mock.method(React, 'useState', initial => {
      const index = cursor++;
      if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
      return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
    });

    t.mock.method(React, 'useEffect', effect => { if (!mounted) { mounted = true; effect(); } });
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
      if (options.method === 'PATCH') {
        requests.push(JSON.parse(options.body));
        return new Response(JSON.stringify(requests.length === 1 ? { message: 'Preço alterado por outro usuário' } : { updated: 2 }), { status: requests.length === 1 ? 409 : 200 });
      }
      if (String(url).endsWith('/settings')) return new Response(JSON.stringify({ settings: { products: { defaultMarginPercent: 12 } } }));
      const items = String(url).includes('/products?')
        ? [{ id: 'a', name: 'Hambúrguer', price: '20.00', active: true }, { id: 'b', name: 'Suco', price: '8.50', active: true }]
        : [];
      return new Response(JSON.stringify({ items, total: items.length }));
    });
    const { default: ProductsPage } = await import('./page.tsx');
    const render = () => { cursor = 0; return ProductsPage(); };
    render();
    await new Promise(resolve => setImmediate(resolve));
    let tree = render();
    for (const checkbox of elements(tree, element => element.type === 'input' && element.props.type === 'checkbox')) checkbox.props.onChange({ target: { checked: true } });
    tree = render();
    const field = label => elements(tree, element => element.props.label === label)[0];
    field('Percentual (%)').props.onChange({ target: { value: '6,25' } });
    tree = render();
    elements(tree, element => element.type === 'button' && element.props.children === 'Calcular prévia')[0].props.onClick();
    tree = render();
    assert.equal(field('Novo preço de Hambúrguer (R$)').props.value, '21.25');
    assert.equal(field('Novo preço de Suco (R$)').props.value, '9.03');
    elements(tree, element => element.type === 'select' && element.props.value === 'increase')[0].props.onChange({ target: { value: 'decrease' } });
    field('Percentual (%)').props.onChange({ target: { value: '5' } });
    tree = render();
    elements(tree, element => element.type === 'button' && element.props.children === 'Calcular prévia')[0].props.onClick();
    tree = render();
    assert.equal(field('Novo preço de Suco (R$)').props.value, '8.08', 'percentage discounts round the final price half up');
    elements(tree, element => element.type === 'select' && element.props.value === 'decrease')[0].props.onChange({ target: { value: 'increase' } });
    field('Percentual (%)').props.onChange({ target: { value: '6,25' } });
    tree = render();
    elements(tree, element => element.type === 'button' && element.props.children === 'Calcular prévia')[0].props.onClick();
    tree = render();
    field('Novo preço de Hambúrguer (R$)').props.onChange({ target: { value: '-1' } });
    tree = render();
    const save = () => elements(tree, element => element.type === 'button' && element.props.children === 'Confirmar preços')[0].props.onClick();
    save();
    assert.equal(requests.length, 0);
    assert.ok(elements(render(), element => String(element.props.message).includes('preços válidos')).length);
    tree = render();
    field('Novo preço de Hambúrguer (R$)').props.onChange({ target: { value: '21,30' } });
    tree = render();
    await save();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(requests[0], { items: [{ id: 'a', expectedPrice: '20.00', price: '21.30' }, { id: 'b', expectedPrice: '8.50', price: '9.03' }] });
    tree = render();
    assert.ok(elements(tree, element => element.props.message === 'Preço alterado por outro usuário').length);
    assert.equal(elements(tree, element => element.props.label === 'Novo preço de Hambúrguer (R$)').length, 1);
    await save();
    await new Promise(resolve => setImmediate(resolve));
    tree = render();
    assert.ok(elements(tree, element => element.props.message === 'Preços atualizados.').length);
    assert.equal(elements(tree, element => element.props.label === 'Novo preço de Hambúrguer (R$)').length, 0);
});

test('catalog assigns a category to an existing product', async t => {
  const state = [];
  let cursor = 0, mounted = false;
  t.mock.method(React, 'useState', initial => {
    const index = cursor++;
    if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
    return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
  });
  t.mock.method(React, 'useEffect', effect => { if (!mounted) { mounted = true; effect(); } });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    if (options.method === 'PATCH') {
      requests.push({ path: String(url), body: JSON.parse(options.body) });
      return new Response(JSON.stringify({ id: 'a' }));
    }
    const path = String(url);
    if (path.endsWith('/settings')) return new Response(JSON.stringify({ settings: { products: { defaultMarginPercent: 0 } } }));
    const items = path.includes('/products?') ? [{ id: 'a', name: 'Suco', price: '8.50', active: true }] : path.endsWith('/products/categories') ? [{ id: 'category-a', name: 'Bebidas' }] : [];
    return new Response(JSON.stringify({ items, total: items.length }));
  });
  const { default: ProductsPage } = await import('./page.tsx');
  const render = () => { cursor = 0; return ProductsPage(); };
  render(); await new Promise(resolve => setImmediate(resolve));
  const tree = render();
  elements(tree, element => element.props['aria-label'] === 'Categoria de Suco')[0].props.onChange({ target: { value: 'category-a' } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests[0], { path: '/api-proxy/products/a', body: { categoryId: 'category-a' } });
});

test('product form persists POS, pickup, packaging and stock options', async t => {
  const state = [];
  let cursor = 0, mounted = false, created;
  t.mock.method(React, 'useState', initial => {
    const index = cursor++;
    if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
    return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
  });
  t.mock.method(React, 'useEffect', effect => { if (!mounted) { mounted = true; effect(); } });
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const path = String(url);
    if (options.method === 'POST') {
      created = JSON.parse(options.body);
      return new Response(JSON.stringify({ id: 'new-product' }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (path.endsWith('/settings')) return new Response(JSON.stringify({ settings: { products: { defaultMarginPercent: 0 } } }));
    return new Response(JSON.stringify({ items: [], total: 0 }), { headers: { 'Content-Type': 'application/json' } });
  });
  const { default: ProductsPage } = await import('./page.tsx');
  const render = () => { cursor = 0; return ProductsPage(); };
  render();
  await new Promise(resolve => setImmediate(resolve));
  let tree = render();
  const field = label => elements(tree, element => element.props.label === label)[0];
  field('Nome').props.onChange({ target: { value: 'Produto variável' } });
  tree = render();
  field('Preço de venda (R$)').props.onChange({ target: { value: '12.50' } });
  tree = render();
  elements(tree, element => element.props.label === 'Preço livre (UN) — permite informar o preço no PDV')[0].props.onChange({ target: { checked: true } });
  tree = render();
  elements(tree, element => element.props.label === 'Sempre mostrar descrição no PDV')[0].props.onChange({ target: { checked: true } });
  tree = render();
  elements(tree, element => element.props.label === 'Ticket de retirada para este produto')[0].props.onChange({ target: { checked: true } });
  tree = render();
  elements(tree, element => element.props.label === 'Habilitar embalagem')[0].props.onChange({ target: { checked: true } });
  tree = render();
  field('Preço da embalagem (R$)').props.onChange({ target: { value: '1.25' } });
  tree = render();
  elements(tree, element => element.props.label === 'Controlar saldo')[0].props.onChange({ target: { checked: true } });
  tree = render();
  field('Estoque inicial').props.onChange({ target: { value: '4.25' } });
  tree = render();
  await elements(tree, element => element.type === 'form')[0].props.onSubmit({ preventDefault() {} });
  assert.equal(created.allowFreePrice, true);
  assert.equal(created.alwaysShowDescription, true);
  assert.equal(created.pickupTicket, true);
  assert.equal(created.packagingEnabled, true);
  assert.equal(created.packagingPrice, 1.25);
  assert.equal(created.stockControlled, true);
  assert.equal(created.initialStock, 4.25);
  assert.equal(created.availableDigitalMenu, true);
  assert.equal(created.availableVirtualStore, true);
  assert.equal(created.availableWhatsappAi, true);
  assert.equal(created.availablePosTerminal, true);
});

test('product form toggles the four independent distribution channels', async t => {
  const page = await mountProducts(t);
  page.find('Nome').props.onChange({ target: { value: 'Pastel Multicanal' } });
  page.find('Preço de venda (R$)').props.onChange({ target: { value: '12.00' } });
  page.find('Disponível na Loja Virtual').props.onChange({ target: { checked: false } });
  page.find('Disponível para o RM Vendedor IA (WhatsApp)').props.onChange({ target: { checked: false } });
  await page.submit();
  const sent = page.requests.find(request => request.method === 'POST' && request.path === '/products')?.body;
  assert.equal(sent.availableDigitalMenu, true);
  assert.equal(sent.availableVirtualStore, false);
  assert.equal(sent.availableWhatsappAi, false);
  assert.equal(sent.availablePosTerminal, true);
});

test('product form: localOnly and isComponent cannot be combined with online channels', async t => {
  const page = await mountProducts(t);
  page.find('Nome').props.onChange({ target: { value: 'Só no balcão' } });
  page.find('Preço de venda (R$)').props.onChange({ target: { value: '10.00' } });
  page.find('Disponível na Loja Virtual').props.onChange({ target: { checked: true } });
  page.find('Somente atendimento local (fora da loja virtual e do robô)').props.onChange({ target: { checked: true } });
  await page.submit();
  const sent = page.requests.find(request => request.method === 'POST' && request.path === '/products')?.body;
  assert.equal(sent.localOnly, true);
  assert.equal(sent.availableVirtualStore, false, 'marcar localOnly desliga a loja virtual');
  assert.equal(sent.availableWhatsappAi, false, 'marcar localOnly desliga o robô');
  assert.equal(sent.availableDigitalMenu, true, 'localOnly preserva o cardápio digital');
});

// ---- product models (pastel, açaí) ----
// Walks an element tree expanding the components that have no hooks (the model sections), so a test can type in their inputs and click their buttons.
function deep(node, predicate, found = []) {
  if (Array.isArray(node)) { for (const child of node) deep(child, predicate, found); return found; }
  if (!React.isValidElement(node)) return found;
  if (predicate(node)) found.push(node);
  if (typeof node.type === 'function') { let output; try { output = node.type(node.props); } catch { output = node.props.children; } deep(output, predicate, found); }
  else deep(node.props.children, predicate, found);
  return found;
}
const ids = { sector: '00000000-0000-4000-8000-000000000a01', bar: '00000000-0000-4000-8000-000000000a02', category: '00000000-0000-4000-8000-000000000b01', massa: '00000000-0000-4000-8000-000000000c01', carne: '00000000-0000-4000-8000-000000000c02', polpa: '00000000-0000-4000-8000-000000000c03' };
const ingredientList = [{ id: ids.massa, name: 'Massa de pastel', unitOfMeasure: 'un', averageCost: '0.50', active: true }, { id: ids.carne, name: 'Carne moída', unitOfMeasure: 'kg', averageCost: '40.00', active: true }, { id: ids.polpa, name: 'Polpa de açaí', unitOfMeasure: 'kg', averageCost: '18.00', active: true }];

async function mountProducts(t, { items = [], models = {}, handler } = {}) {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { getElementById: () => null } });
  t.after(() => (previousDocument ? Object.defineProperty(globalThis, 'document', previousDocument) : delete globalThis.document));
  const state = []; const requests = []; let cursor = 0, mounted = false, created = 0;
  t.mock.method(React, 'useState', initial => {
    const index = cursor++;
    if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
    return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
  });
  t.mock.method(React, 'useEffect', effect => { if (!mounted) { mounted = true; effect(); } });
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const path = String(url).replace('/api-proxy', ''); const method = options.method ?? 'GET'; const body = options.body ? JSON.parse(options.body) : undefined;
    requests.push({ method, path, body });
    const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    const custom = handler?.({ method, path, body }, reply); if (custom) return custom;
    if (method !== 'GET') return reply({ id: `new-${++created}`, product: { id: `new-${created}` } }, 201);
    if (path.endsWith('/settings')) return reply({ settings: { products: { defaultMarginPercent: 30 } } });
    if (path.startsWith('/products?')) return reply({ items, total: items.length });
    if (path === '/production/sectors') return reply({ items: [{ id: ids.sector, name: 'Pastelaria' }, { id: ids.bar, name: 'Bar' }], total: 2 });
    if (path === '/products/categories') return reply({ items: [{ id: ids.category, name: 'Pastéis e açaís' }], total: 1 });
    if (path === '/inventory/ingredients') return reply({ items: ingredientList, total: ingredientList.length });
    const model = /^\/products\/([^/]+)\/model$/.exec(path); if (model && models[model[1]]) return reply(models[model[1]]);
    return reply({ items: [], total: 0 });
  });
  const { default: ProductsPage } = await import('./page.tsx');
  const { ModelSections, ModelRecipe } = await import('../../components/product-models/model-sections.tsx');
  const { ModelBanner } = await import('../../components/product-models/template-picker.tsx');
  const settle = async () => { for (let round = 0; round < 4; round++) await new Promise(resolve => setImmediate(resolve)); };
  const tree = () => { cursor = 0; return ProductsPage(); };
  tree(); await settle();
  const page = {
    requests, settle, tree, ModelBanner,
    find: (label, root = tree()) => elements(root, element => element.props.label === label)[0],
    choose: key => { page.find('Começar de um modelo').props.onChange(key); },
    tabs: () => page.find('Seções do produto'),
    setTab: key => page.tabs().props.onChange(key),
    message: () => elements(tree(), element => typeof element.props.message === 'string')[0]?.props,
    submit: async () => { await elements(tree(), element => element.type === 'form')[0].props.onSubmit({ preventDefault() {} }); await settle(); },
    saveButton: () => elements(tree(), element => element.type === 'button' && ['Adicionar produto', 'Salvar alterações'].includes(element.props.children))[0],
    section: () => elements(tree(), element => element.type === ModelSections)[0],
    recipe: () => elements(tree(), element => element.type === ModelRecipe)[0],
  };
  // Typing and clicking inside a section (the model tab) or in the ficha técnica tab.
  const root = which => (which === 'recipe' ? page.recipe() : page.section());
  page.type = (which, label, value) => { const input = deep(root(which), element => element.props['aria-label'] === label || element.props.label === label)[0]; assert.ok(input, `no field "${label}"`);   input.props.onChange({ target: { value } }); };
  page.click = (which, text, scopeLabel) => {
    const scope = scopeLabel ? deep(root(which), element => element.props['aria-label'] === scopeLabel)[0] : root(which);
    const button = deep(scope, element => element.type === 'button' && ([].concat(element.props.children).join('') === text || element.props['aria-label'] === text))[0]; assert.ok(button, `no button "${text}"`); button.props.onClick();
  };
  page.value = (which, label) => deep(root(which), element => element.props['aria-label'] === label || element.props.label === label)[0]?.props.value;
  return page;
}
const posts = page => page.requests.filter(request => request.method !== 'GET').map(request => `${request.method} ${request.path}`);

test('choosing each of the eight models loads what it needs: açaí and pastel open their own form under a header, the others keep the plain product form', async t => {
  const page = await mountProducts(t);
  assert.equal(page.find('Começar de um modelo').props.value, 'basic', 'the basic registration is the default');
  const plain = ['Dados', 'Adicionais', 'Foto', 'Balança', 'Fiscal']; const model = ['Dados', 'Modelo', 'Ficha técnica', 'Foto', 'Fiscal'];
  for (const key of ['basic', 'pizza', 'burger', 'acai', 'sushi', 'meal', 'pastel', 'combo']) {
    page.choose(key);
    const banners = elements(page.tree(), element => element.type === page.ModelBanner); const own = key === 'acai' || key === 'pastel';
    assert.equal(page.find('Começar de um modelo').props.value, key);
    assert.equal(banners.length, own ? 1 : 0, key);
    if (own) { assert.equal(banners[0].props.template.key, key); assert.match(banners[0].props.template.image.src, new RegExp(`/product-templates/${key}\\.webp$`)); }
    assert.deepEqual(page.tabs().props.tabs.map(tab => tab.label), own ? model : plain, key);
    assert.equal(page.find('Preço de venda (R$)') !== undefined, !own, `${key}: the sale price field exists only where the price is not defined by sizes`);
  }
  assert.ok(page.requests.some(request => request.path === '/inventory/ingredients'), 'the ingredients for the stock links are loaded when a model is chosen');
  page.choose('basic');
  assert.equal(elements(page.tree(), element => element.type === page.ModelBanner).length, 0);
});

test('pastel: the form loads its fields, takes sizes, flavors, fillings, extras, recipe, cost and margin, and saves everything in one request', async t => {
  const { modelInputSchema, resolveModel } = await import('../../../api/src/lib/product-models.ts');
  const page = await mountProducts(t);
  page.choose('pastel'); await page.settle();
  page.find('Nome').props.onChange({ target: { value: 'Pastel de Carne' } });
  page.find('Setor de produção').props.onChange({ target: { value: ids.sector } }); page.find('Categoria').props.onChange({ target: { value: ids.category } });
  page.find('Tempo de preparo (min)').props.onChange({ target: { value: '8' } });
  elements(page.tree(), element => element.type === 'textarea' && element.props.maxLength === 2000)[0].props.onChange({ target: { value: 'Pastel dourado e crocante' } });
  page.find('Controlar saldo').props.onChange({ target: { checked: true } }); page.find('Estoque inicial').props.onChange({ target: { value: '10' } });
  assert.equal(page.find('Preço base — a partir do menor tamanho (R$)').props.value, '', 'the base price is defined by the sizes');

  page.setTab('model');
  assert.deepEqual(['Pequeno', 'Médio', 'Grande'], [1, 2, 3].map(number => page.value('model', `Tamanho ${number}: nome`)), 'default sizes are loaded with the model');
  assert.equal(page.value('model', 'Tamanho 1: volume em ml'), undefined, 'the pastel has no ml');
  page.type('model', 'Tipo de pastel', 'Assado (forno)');
  [['1', '10'], ['2', '14'], ['3', '18']].forEach(([number, price]) => page.type('model', `Tamanho ${number}: Preço final (R$)`, price));
  page.type('model', 'Tamanho 2: ingrediente do estoque', ids.carne); page.type('model', 'Tamanho 2: quantidade baixada do estoque', '0,03');
  page.click('model', '+ Carne', 'Sugestões de sabores'); page.click('model', '+ Frango com catupiry', 'Sugestões de sabores'); page.click('model', '+ Outro sabor', 'Sugestões de sabores');
  page.type('model', 'Sabor 2: Diferença de preço (R$)', '2'); page.type('model', 'Sabor 3: nome', 'Pizza de forno');
  page.type('model', 'Sabor 1: ingrediente do estoque', ids.carne); page.type('model', 'Sabor 1: quantidade baixada do estoque', '0,05');
  page.click('model', '+ Outro recheio', 'Sugestões de recheios'); page.type('model', 'Recheio 1: nome', 'Catupiry extra'); page.type('model', 'Recheio 1: Preço adicional (R$)', '3');
  page.click('model', '+ Ovo', 'Sugestões de adicionais e complementos'); page.type('model', 'Adicional 1: Preço adicional (R$)', '2,5'); page.type('model', 'Adicional 1: setor de produção', ids.bar);
  page.type('model', 'Adicionais e complementos: máximo de escolhas', '2');
  assert.equal(page.value('model', 'Sabor 3: nome'), 'Pizza de forno'); assert.equal(page.value('model', 'Tipo de pastel'), 'Assado (forno)');
  page.setTab('data'); assert.equal(page.find('Preço base — a partir do menor tamanho (R$)').props.value, '10.00');

  page.setTab('recipe');
  page.click('recipe', 'Adicionar ingrediente'); page.type('recipe', 'Ingrediente 1 da ficha técnica', ids.massa); page.type('recipe', 'Quantidade do ingrediente 1 da ficha técnica', '1');
  page.click('recipe', 'Adicionar ingrediente'); page.type('recipe', 'Ingrediente 2 da ficha técnica', ids.carne); page.type('recipe', 'Quantidade do ingrediente 2 da ficha técnica', '0,02');
  page.type('recipe', 'Margem de lucro desejada (%)', '80');
  const costButton = deep(page.recipe(), element => element.type === 'button' && element.props.children === 'usar como custo de produção')[0];
  assert.ok(costButton, 'the cost of the ficha is offered as the production cost'); costButton.props.onClick();
  assert.equal(page.value('recipe', 'Custo de produção (R$)'), '1.30', '1 massa × 0,50 + 0,02 kg × 40');

  await page.submit();
  assert.deepEqual(posts(page), ['POST /products/models/pastel'], 'one operation: no separate product, group or recipe requests');
  const { product, model } = page.requests.find(request => request.method === 'POST').body;
  assert.equal('price' in product, false);
  assert.deepEqual([product.name, product.sectorId, product.categoryId, product.prepTimeMinutes, product.description, product.cost, product.stockControlled, product.initialStock], ['Pastel de Carne', ids.sector, ids.category, 8, 'Pastel dourado e crocante', 1.3, true, 10]);
  assert.equal(product.soldByWeight, false); assert.equal(product.allowFreePrice, false);
  assert.deepEqual(model.config, { type: 'Assado (forno)' });
  assert.deepEqual(model.sizes.map(size => [size.name, size.price, size.ingredientId, size.ingredientQuantity]), [['Pequeno', 10, null, null], ['Médio', 14, ids.carne, 0.03], ['Grande', 18, null, null]]);
  assert.deepEqual(model.groups.flavor.options.map(option => [option.name, option.price, option.ingredientId, option.ingredientQuantity]), [['Carne', 0, ids.carne, 0.05], ['Frango com catupiry', 2, null, null], ['Pizza de forno', 0, null, null]]);
  assert.deepEqual([model.groups.flavor.minSelect, model.groups.flavor.maxSelect, model.groups.filling.maxSelect, model.groups.extra.maxSelect], [1, 1, 3, 2]);
  assert.deepEqual(model.groups.filling.options.map(option => [option.name, option.price]), [['Catupiry extra', 3]]);
  assert.deepEqual(model.groups.extra.options.map(option => [option.name, option.price, option.sectorId]), [['Ovo', 2.5, ids.bar]]);
  assert.deepEqual(model.recipe, { yield: 1, notes: null, ingredients: [{ ingredientId: ids.massa, quantity: 1 }, { ingredientId: ids.carne, quantity: 0.02 }] });
  assert.deepEqual(model.pricing, { marginPercent: 80 });
  const accepted = modelInputSchema.safeParse(model); assert.ok(accepted.success, JSON.stringify(accepted.error?.issues));
  const resolved = resolveModel('pastel', accepted.data); assert.ok('model' in resolved, JSON.stringify(resolved));
  assert.equal(resolved.model.base.toFixed(2), '10.00');
  const notice = page.message(); assert.equal(notice.kind, 'success'); assert.match(notice.message, /^Produto cadastrado com o modelo de pastel/);
  assert.equal(page.find('Começar de um modelo').props.value, 'basic', 'the form is cleared for the next product');
  assert.equal(page.find('Nome').props.value, '');
});

test('açaí: sizes in ml (including a custom one), base and every topping group with its own price, saved in one request; mistakes stop the save on the right tab', async t => {
  const { modelInputSchema, resolveModel } = await import('../../../api/src/lib/product-models.ts');
  const page = await mountProducts(t);
  page.choose('acai');
  page.find('Nome').props.onChange({ target: { value: 'Açaí Tradicional' } }); page.find('Setor de produção').props.onChange({ target: { value: ids.sector } });
  page.setTab('model');
  assert.deepEqual([1, 2, 3, 4].map(number => page.value('model', `Tamanho ${number}: volume em ml`)), ['300', '400', '500', '700'], 'sizes in ml are loaded with the model');
  assert.equal(page.value('model', 'Tipo de pastel'), undefined, 'the pastel type does not exist here');
  [['1', '15'], ['2', '18'], ['3', '21'], ['4', '27']].forEach(([number, price]) => page.type('model', `Tamanho ${number}: Preço final (R$)`, price));
  page.click('model', '+ Tamanho personalizado'); page.type('model', 'Tamanho 5: volume em ml', '1000'); page.type('model', 'Tamanho 5: nome', 'Barca'); page.type('model', 'Tamanho 5: Preço final (R$)', '40');
  page.click('model', 'Remover Tamanho 2');
  assert.deepEqual([1, 2, 3, 4].map(number => page.value('model', `Tamanho ${number}: volume em ml`)), ['300', '500', '700', '1000']);

  await page.submit();
  assert.deepEqual(posts(page), [], 'the base is required: nothing is sent');
  assert.equal(page.message().message, 'Cadastre ao menos uma base de açaí.'); assert.equal(page.message().kind, 'error'); assert.equal(page.tabs().props.value, 'model');

  page.click('model', '+ Açaí tradicional', 'Sugestões de base de açaí'); page.click('model', '+ Açaí zero', 'Sugestões de base de açaí'); page.type('model', 'Base 2: Diferença de preço (R$)', '2');
  page.click('model', '+ Granola', 'Sugestões de complementos'); page.type('model', 'Complemento 1: Preço adicional (R$)', '2'); page.type('model', 'Complemento 1: ingrediente do estoque', ids.polpa); page.type('model', 'Complemento 1: quantidade baixada do estoque', '0,02');
  page.click('model', '+ Banana', 'Sugestões de frutas'); page.type('model', 'Fruta 1: Preço adicional (R$)', '1,5');
  page.click('model', '+ Leite condensado', 'Sugestões de coberturas'); page.type('model', 'Cobertura 1: Preço adicional (R$)', '2');
  page.click('model', '+ Creme de ninho', 'Sugestões de cremes'); page.type('model', 'Creme 1: Preço adicional (R$)', '4');
  page.click('model', '+ Chantilly', 'Sugestões de adicionais'); page.type('model', 'Adicional 1: Preço adicional (R$)', '2,5');
  await page.submit();
  assert.deepEqual(posts(page), ['POST /products/models/acai']);
  const { product, model } = page.requests.find(request => request.method === 'POST').body;
  assert.equal(product.name, 'Açaí Tradicional'); assert.equal(product.stockControlled, false);
  assert.deepEqual(model.sizes.map(size => [size.name, size.ml, size.price]), [[undefined, 300, 15], [undefined, 500, 21], [undefined, 700, 27], ['Barca', 1000, 40]]);
  assert.equal(model.config, undefined); assert.equal(model.recipe, null);
  assert.deepEqual(Object.keys(model.groups), ['base', 'complement', 'fruit', 'topping', 'cream', 'extra']);
  assert.deepEqual(model.groups.base.options.map(option => [option.name, option.price]), [['Açaí tradicional', 0], ['Açaí zero', 2]]);
  assert.deepEqual(model.groups.complement.options[0], { name: 'Granola', price: 2, sectorId: null, ingredientId: ids.polpa, ingredientQuantity: 0.02 });
  const resolved = resolveModel('acai', modelInputSchema.parse(model)); assert.ok('model' in resolved, JSON.stringify(resolved));
  assert.deepEqual(resolved.model.sizes.map(size => size.price.toFixed(2)), ['0.00', '6.00', '12.00', '25.00'], 'every size is billed as the difference to the cheapest one');
  assert.match(page.message().message, /^Produto cadastrado com o modelo de açaí/);
});

test('editing a pastel reopens it fully populated from the database and saves through the model endpoint, keeping what was not touched', async t => {
  const stored = { id: 'p1', name: 'Pastel de Carne', price: '10.00', cost: '4.50', active: true, modelKey: 'pastel', modelConfig: { type: 'Forno' }, description: 'Dourado', prepTimeMinutes: 8, stockControlled: true, stockQuantity: '8.000', stockMin: '2', sector: { id: ids.sector, name: 'Pastelaria' }, category: { id: ids.category, name: 'Pastéis e açaís' }, measureUnit: 'UN', productType: 'FINISHED', allowNotes: true };
  const option = (id, name, price, extra = {}) => ({ id, name, price, sectorId: null, ingredientId: null, ingredientQuantity: null, ...extra });
  const state = {
    key: 'pastel', label: 'Modelo de pastel', product: stored, config: { type: 'Forno' },
    sizes: [option('s1', 'Pequeno', '10.00'), option('s2', 'Médio', '14.00', { ingredientId: ids.carne, ingredientQuantity: '0.030' }), option('s3', 'Grande', '18.00')].map(size => ({ ...size, ml: null })),
    groups: { flavor: { id: 'g2', name: 'Sabores — Pastel de Carne', minSelect: 1, maxSelect: 1, options: [option('f1', 'Carne', '0.00'), option('f2', 'Queijo', '0.00'), option('f3', 'Frango com catupiry', '2.00')] }, extra: { id: 'g3', name: 'Adicionais — Pastel de Carne', minSelect: 0, maxSelect: 2, options: [option('e1', 'Bacon', '3.00')] } },
    recipe: { yield: '1.000', notes: 'Massa e óleo', ingredients: [{ ingredientId: ids.massa, quantity: '1.000', ingredient: { id: ids.massa, name: 'Massa de pastel', unitOfMeasure: 'un', averageCost: '0.50' } }] }, pricing: { marginPercent: 80 },
  };
  const plain = { id: 'p2', name: 'Suco de laranja', price: '8.50', cost: null, active: true, modelKey: null, modelConfig: null };
  const page = await mountProducts(t, { items: [stored, plain], models: { p1: state }, handler: ({ path }, reply) => (path.includes('page=2') ? reply({ items: [], total: 2 }) : undefined) });
  // The table rows are plain <tr> elements: the edit button of a product is found through its row.
  const edit = name => { const row = elements(page.tree(), element => element.type === 'tr' && JSON.stringify(element.props.children).includes(name))[0]; elements(row, element => element.type === 'button' && element.props.children === 'Editar')[0].props.onClick(); };

  edit('Pastel de Carne');
  assert.equal(page.saveButton().props.disabled, true, 'saving waits for the model to load');
  await page.settle();
  assert.equal(page.saveButton().props.disabled, false);
  await elements(page.tree(), element => element.type === 'button' && element.props.children === 'Próxima')[0].props.onClick(); await page.settle();
  assert.equal(elements(page.tree(), element => element.type === page.ModelBanner).length, 1, 'going to another page of the list does not drop the model form of the product being edited');
  assert.equal(page.saveButton().props.disabled, false);
  assert.ok(page.requests.some(request => request.method === 'GET' && request.path === '/products/p1/model'));
  assert.equal(elements(page.tree(), element => element.type === page.ModelBanner)[0].props.editing, true);
  assert.deepEqual(page.tabs().props.tabs.map(tab => tab.label), ['Dados', 'Modelo', 'Ficha técnica', 'Foto', 'Fiscal', 'Custos e margens']);
  assert.equal(page.find('Nome').props.value, 'Pastel de Carne'); assert.equal(page.find('Setor de produção').props.value, ids.sector);
  assert.equal(page.find('Preço base — a partir do menor tamanho (R$)').props.value, '10.00');

  page.setTab('model');
  assert.equal(page.value('model', 'Tipo de pastel'), 'Outro (personalizado)', '"Forno" is not one of the listed types: it reopens as a custom type');
  assert.equal(page.value('model', 'Tipo personalizado'), 'Forno');
  assert.deepEqual([1, 2, 3].map(number => page.value('model', `Tamanho ${number}: Preço final (R$)`)), ['10', '14', '18']);
  assert.equal(page.value('model', 'Tamanho 2: ingrediente do estoque'), ids.carne); assert.equal(page.value('model', 'Tamanho 2: quantidade baixada do estoque'), '0.03');
  assert.deepEqual([1, 2, 3].map(number => page.value('model', `Sabor ${number}: nome`)), ['Carne', 'Queijo', 'Frango com catupiry']);
  assert.equal(page.value('model', 'Sabor 3: Diferença de preço (R$)'), '2'); assert.equal(page.value('model', 'Adicional 1: nome'), 'Bacon'); assert.equal(page.value('model', 'Adicionais e complementos: máximo de escolhas'), '2');
  page.setTab('recipe');
  assert.equal(page.value('recipe', 'Ingrediente 1 da ficha técnica'), ids.massa); assert.equal(page.value('recipe', 'Margem de lucro desejada (%)'), '80'); assert.equal(page.value('recipe', 'Custo de produção (R$)'), '4.50');

  page.setTab('model');
  page.type('model', 'Tamanho 2: Preço final (R$)', '15');
  page.click('model', 'Remover Sabor 2'); page.click('model', '+ Calabresa', 'Sugestões de sabores');
  await page.submit();
  assert.deepEqual(posts(page), ['PUT /products/p1/model']);
  const { product, model } = page.requests.find(request => request.method === 'PUT').body;
  assert.equal(product.name, 'Pastel de Carne'); assert.equal(product.cost, 4.5); assert.equal(product.active, true); assert.equal('price' in product, false); assert.equal('initialStock' in product, false, 'the balance is not reset when a product is edited');
  assert.equal(product.stockControlled, true); assert.equal(product.stockMin, 2);
  assert.deepEqual(model.sizes.map(size => [size.name, size.price]), [['Pequeno', 10], ['Médio', 15], ['Grande', 18]]);
  assert.deepEqual(model.groups.flavor.options.map(entry => entry.name), ['Carne', 'Frango com catupiry', 'Calabresa']);
  assert.deepEqual(model.config, { type: 'Forno' }); assert.deepEqual(model.pricing, { marginPercent: 80 });
  assert.deepEqual(model.recipe, { yield: 1, notes: 'Massa e óleo', ingredients: [{ ingredientId: ids.massa, quantity: 1 }] });
  assert.equal(page.message().message, 'Produto atualizado.'); assert.equal(page.find('Nome').props.value, '', 'the edit is closed');
});

test('products registered without a model, and the previous models, keep their usual flows', async t => {
  const plain = { id: 'p2', name: 'Suco de laranja', price: '8.50', cost: '3.00', active: true, modelKey: null, modelConfig: null, category: null, sector: null };
  const page = await mountProducts(t, { items: [plain] });
  const row = elements(page.tree(), element => element.type === 'tr' && JSON.stringify(element.props.children).includes('Suco de laranja'))[0];
  elements(row, element => element.type === 'button' && element.props.children === 'Editar')[0].props.onClick(); await page.settle();
  assert.equal(page.requests.some(request => request.path.endsWith('/model')), false, 'no model request for a plain product');
  assert.equal(elements(page.tree(), element => element.type === page.ModelBanner).length, 0);
  assert.deepEqual(page.tabs().props.tabs.map(tab => tab.label), ['Dados', 'Adicionais', 'Foto', 'Balança', 'Fiscal', 'Custos e margens']);
  assert.equal(page.find('Preço de venda (R$)').props.value, '8.50');
  page.find('Preço de venda (R$)').props.onChange({ target: { value: '9.00' } });
  await page.submit();
  assert.deepEqual(posts(page), ['PATCH /products/p2']); assert.equal(page.requests.find(request => request.method === 'PATCH').body.price, 9);

  page.choose('pizza');
  page.find('Nome').props.onChange({ target: { value: 'Pizza de calabresa' } }); page.find('Preço de venda (R$)').props.onChange({ target: { value: '40' } });
  await page.submit();
  const sent = posts(page).slice(1);
  assert.equal(sent[0], 'POST /products', 'a pizza is still a plain product');
  assert.equal(sent.filter(request => request === 'POST /catalog/modifier-groups').length, 3, 'with its three groups created and attached afterwards');
  assert.match(sent.at(-1), /^PUT \/catalog\/products\/new-\d+\/modifier-groups$/, 'linked to the product that was just created');
  assert.equal(page.requests.findLast(request => request.method === 'PUT').body.groupIds.length, 3);
  assert.equal(posts(page).some(request => request.includes('/models/')), false);
});

test('the model sections render for both models, and "usar no menor tamanho" moves the price of the cheapest size', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ModelSections, ModelRecipe, withBasePrice } = await import('../../components/product-models/model-sections.tsx');
  const { emptyModelForm } = await import('../../lib/product-models.ts');
  const sectors = [{ id: ids.sector, name: 'Pastelaria' }];
  for (const [key, titles] of [['pastel', ['Tamanhos e preços', 'Sabores', 'Recheios', 'Adicionais e complementos', 'Tipo de pastel']], ['acai', ['Tamanhos e preços', 'Base de açaí', 'Complementos', 'Frutas', 'Coberturas', 'Cremes', 'Adicionais']]]) {
    const form = emptyModelForm(key);
    const html = renderToStaticMarkup(React.createElement(ModelSections, { modelKey: key, form, onChange() {}, sectors, ingredients: ingredientList }));
    for (const title of titles) assert.ok(html.includes(title), `${key}: ${title}`);
    assert.match(html, /aria-label="Tamanho 1: Preço final \(R\$\)"/); assert.match(html, /Obrigatório/); assert.match(html, /Como o preço funciona/);
    const recipe = renderToStaticMarkup(React.createElement(ModelRecipe, { form, onChange() {}, ingredients: ingredientList, cost: '', onCostChange() {}, defaultMarginPercent: 30 }));
    assert.match(recipe, /Ingredientes e ficha técnica/); assert.match(recipe, /Custo de produção e margem/);
    assert.doesNotMatch(renderToStaticMarkup(React.createElement(ModelRecipe, { form, onChange() {}, ingredients: ingredientList, cost: '', onCostChange() {}, defaultMarginPercent: 30, canSeeCosts: false })), /Custo de produção/, 'costs are hidden from profiles without financial access');
  }
  const form = emptyModelForm('acai'); form.sizes[0].price = '15'; form.sizes[1].price = '18'; form.sizes[2].price = '12';
  assert.deepEqual(withBasePrice(form, 13.5).sizes.map(size => size.price), ['15', '18', '13.50', ''], 'the cheapest priced size moves');
  assert.equal(withBasePrice(emptyModelForm('acai'), 9).sizes[0].price, '9.00');
});
