import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPalette, DEFAULT_BRAND, paletteVars } from './palette.ts';
import { nextOpening, openLabel, weeklyLines } from './hours.ts';
import { hideDocument, isValidCnpj, isValidCpf, isValidPhone, maskCep, maskDocument, maskPhone } from './mask.ts';
import { addressComplete, addressLine, emptyAddress, fromViaCep, placeKey, zoneForNeighborhood } from './zones.ts';
import { categoryGlyph } from './category-icon.ts';
import { addLine, cartItems, cartSubtotal, lineProblem, lineTotal, lineUnitPrice, maxFor, needsChoices, readLines, reconcile, selectionError, setQuantity, unitsCount } from './cart.ts';
import { friendly, problemMessage } from './messages.ts';
import { buildSlides, featuredProducts } from './slides.ts';
import { newSession, orderStateTone, readSession, redeemProgress, reorderPlan } from './account.ts';

const slot = (day, start, end) => ({ day, start, end });

test('palette: the restaurant colour becomes a vivid accent with readable text on it', () => {
  const gold = buildPalette(DEFAULT_BRAND);
  assert.match(gold.accent, /^#[0-9a-f]{6}$/);
  assert.equal(gold.onAccent, '#1a1304', 'dark text on gold');
  assert.notEqual(gold.accentHi, gold.accentLo);
  assert.equal(buildPalette('#0b2a6b').onAccent, '#ffffff', 'a dark brand colour is lifted but still gets white text only when it stays dark');
  assert.deepEqual(Object.keys(paletteVars(gold)).sort(), ['--sf-accent', '--sf-accent-hi', '--sf-accent-lo', '--sf-accent-rgb', '--sf-on-accent']);
  assert.deepEqual(buildPalette('not-a-color'), gold, 'invalid input falls back to the default gold');
  const grey = buildPalette('#808080');
  assert.equal(grey.accent.slice(1, 3), grey.accent.slice(3, 5), 'a neutral brand colour stays neutral');
});

test('opening hours: consecutive days with the same hours become one line', () => {
  const week = [0, 1, 2, 3, 4, 5, 6].map(day => slot(day, '11:00', '23:00'));
  assert.deepEqual(weeklyLines(week), ['Seg a Dom: 11h às 23h']);
  assert.deepEqual(weeklyLines([slot(6, '12:00', '16:00'), slot(0, '12:00', '16:00')]), ['Sáb e Dom: 12h às 16h']);
  assert.deepEqual(weeklyLines([slot(1, '11:00', '15:00'), slot(1, '18:00', '23:30'), slot(2, '11:00', '15:00'), slot(2, '18:00', '23:30'), slot(5, '10:30', '22:00')]), ['Seg e Ter: 11h às 15h e 18h às 23h30', 'Sex: 10h30 às 22h']);
  assert.deepEqual(weeklyLines([]), []);
});

test('opening hours: when a closed store opens next, in the restaurant time zone', () => {
  const hours = { timezone: 'America/Sao_Paulo', mode: 'SCHEDULE', weekly: [slot(1, '11:00', '23:00'), slot(3, '18:00', '23:00')] };
  // 2026-12-02 is a Wednesday; 09:00 in São Paulo = 12:00 UTC
  assert.equal(nextOpening(hours, new Date('2026-12-02T12:00:00Z')), 'Abre hoje às 18h');
  assert.equal(nextOpening(hours, new Date('2026-12-02T23:30:00Z')), 'Abre Seg às 11h', 'after closing the next slot is on Monday');
  assert.equal(nextOpening(hours, new Date('2026-11-30T05:00:00Z')), 'Abre hoje às 11h');
  assert.equal(nextOpening({ ...hours, mode: 'OPEN' }, new Date()), null);
  assert.deepEqual(openLabel(true, hours, new Date()), { text: 'Aberto agora', detail: null });
  assert.equal(openLabel(false, hours, new Date('2026-12-02T12:00:00Z')).text, 'Fechado');
});

test('masks and validation: CPF, CNPJ, phone and CEP', () => {
  assert.equal(maskDocument('52998224725'), '529.982.247-25');
  assert.equal(maskDocument('529982'), '529.982');
  assert.equal(maskDocument('11222333000181'), '11.222.333/0001-81');
  assert.equal(isValidCpf('529.982.247-25'), true);
  assert.equal(isValidCpf('529.982.247-24'), false);
  assert.equal(isValidCpf('111.111.111-11'), false);
  assert.equal(isValidCnpj('11.222.333/0001-81'), true);
  assert.equal(maskPhone('11999998888'), '(11) 99999-8888');
  assert.equal(maskPhone('1133334444'), '(11) 3333-4444');
  assert.equal(maskPhone('1'), '(1');
  assert.equal(maskPhone(''), '');
  assert.equal(isValidPhone('(11) 99999-8888'), true);
  assert.equal(isValidPhone('+55 11 99999-8888'), true);
  assert.equal(isValidPhone('99999'), false);
  assert.equal(maskCep('01310100'), '01310-100');
  assert.equal(hideDocument('52998224725'), '529.***.***-25');
  assert.equal(hideDocument('abc'), '');
});

test('zones: the neighborhood the customer types finds the zone that serves it', () => {
  const zones = [{ id: 'z1', name: 'Zona Centro', fee: 5, neighborhoods: ['Centro', 'Vila Nova'] }, { id: 'z2', name: 'Zona Sul', fee: 9, neighborhoods: ['Jardim São José'] }, { id: 'z3', name: 'Bairro Alto', fee: 12, neighborhoods: [] }];
  assert.equal(zoneForNeighborhood(zones, 'centro').id, 'z1');
  assert.equal(zoneForNeighborhood(zones, ' VILA   nova ').id, 'z1');
  assert.equal(zoneForNeighborhood(zones, 'Jd. Sao Jose').id, 'z2', 'abbreviations and accents do not matter');
  assert.equal(zoneForNeighborhood(zones, 'bairro alto').id, 'z3', 'a zone answers to its own name too');
  assert.equal(zoneForNeighborhood(zones, 'Outro Lugar'), null);
  assert.equal(zoneForNeighborhood(zones, ''), null);
  assert.equal(placeKey('São João-Batista'), 'sao joao batista');
});

test('address: pieces become one line for the kitchen and the courier', () => {
  const parts = { ...emptyAddress, street: 'Rua das Flores', number: '99', complement: 'apto 2', district: 'Centro', city: 'Sua Cidade/SP', cep: '01310-100' };
  assert.equal(addressLine(parts), 'Rua das Flores, 99 - apto 2 - Centro - Sua Cidade/SP - CEP 01310-100');
  assert.equal(addressLine({ ...emptyAddress, street: 'Rua A', number: '1', district: 'Centro' }), 'Rua A, 1 - Centro');
  assert.equal(addressComplete(parts), true);
  assert.equal(addressComplete({ ...parts, number: '' }), false);
  assert.deepEqual(fromViaCep({ logradouro: 'Av. Paulista', bairro: 'Bela Vista', localidade: 'São Paulo', uf: 'SP' }), { street: 'Av. Paulista', district: 'Bela Vista', city: 'São Paulo/SP' });
  assert.equal(fromViaCep({ erro: true }), null);
});

test('category glyph follows the name and never guesses from a fragment of a word', () => {
  assert.equal(categoryGlyph('Hambúrgueres'), 'burger');
  assert.equal(categoryGlyph('Pizzas'), 'pizza');
  assert.equal(categoryGlyph('Porções'), 'fries');
  assert.equal(categoryGlyph('Açaí'), 'bowl');
  assert.equal(categoryGlyph('Bebidas'), 'drink');
  assert.equal(categoryGlyph('Sobremesas'), 'cake');
  assert.equal(categoryGlyph('Cervejas'), 'beer');
  assert.equal(categoryGlyph('Pratos da casa'), 'cloche', '"casa" is not "asa"');
  assert.equal(categoryGlyph('Novidades'), 'cloche', '"novidades" is not "ovo"');
  assert.equal(categoryGlyph('Outros'), 'cloche');
});

const burger = { id: 'p1', name: 'Artesanal', price: '30.00', promoPrice: '27.00', stock: { soldOut: false, max: 5, left: 5 }, modifierGroups: [{ id: 'g1', name: 'Extras', minSelect: 0, maxSelect: 2, options: [{ id: 'o1', name: 'Bacon', price: '4.00' }, { id: 'o2', name: 'Queijo', price: '3.50' }] }, { id: 'g2', name: 'Ponto', minSelect: 1, maxSelect: 1, options: [{ id: 'o3', name: 'Mal passado', price: '0' }, { id: 'o4', name: 'Bem passado', price: '0' }] }], packagingEnabled: true, packagingPrice: '1.50' };
const soda = { id: 'p2', name: 'Refrigerante', price: '7.00' };
const kilo = { id: 'p3', name: 'Self-service', price: '60.00', soldByWeight: true };
const byId = { p1: burger, p2: soda, p3: kilo };
const draft = (productId, extra = {}) => ({ productId, quantity: 1, weight: '', notes: '', mods: {}, withPackaging: false, ...extra });

test('cart: price of a line = promotion price + add-ons + packaging, times the quantity', () => {
  const line = { id: 'a', ...draft('p1', { quantity: 2, mods: { o1: 1, o2: 2, o3: 1 }, withPackaging: true }) };
  assert.equal(lineUnitPrice(burger, line), 27 + 4 + 7 + 1.5);
  assert.equal(lineTotal(burger, line), 2 * 39.5);
  assert.equal(lineTotal(kilo, { id: 'k', ...draft('p3', { weight: '0,350' }) }), 21, 'price per kg times the weight');
  assert.equal(cartSubtotal([line, { id: 'b', ...draft('p2', { quantity: 3 }) }], byId), 79 + 21);
  assert.equal(cartSubtotal([{ id: 'x', ...draft('gone') }], byId), 0, 'a product that left the menu counts nothing');
});

test('cart: modifier pricing modes (HIGHEST and AVERAGE) match the backend for half-and-half items', () => {
  const pizza = {
    id: 'pz', name: 'Pizza Grande', price: '0.00',
    modifierGroups: [
      { id: 's', name: 'Sabores', minSelect: 1, maxSelect: 2, pricingMode: 'HIGHEST', options: [{ id: 's1', name: 'Calabresa', price: '48.00' }, { id: 's2', name: 'Mussarela', price: '42.00' }] },
      { id: 'b', name: 'Borda', minSelect: 0, maxSelect: 1, pricingMode: 'SUM', options: [{ id: 'b1', name: 'Catupiry', price: '8.00' }] },
    ],
  };
  assert.equal(lineUnitPrice(pizza, draft('pz', { mods: { s1: 1, s2: 1, b1: 1 } })), 56);
  const avgPizza = { ...pizza, modifierGroups: [{ ...pizza.modifierGroups[0], pricingMode: 'AVERAGE' }, pizza.modifierGroups[1]] };
  assert.equal(lineUnitPrice(avgPizza, draft('pz', { mods: { s1: 1, s2: 1, b1: 1 } })), 53);
});

test('cart: same product with the same choices merges, other choices are another line, quantity respects stock', () => {
  let lines = addLine([], soda, draft('p2'));
  lines = addLine(lines, soda, draft('p2'));
  assert.equal(lines.length, 1); assert.equal(lines[0].quantity, 2);
  lines = addLine(lines, burger, draft('p1', { mods: { o3: 1 } }));
  lines = addLine(lines, burger, draft('p1', { mods: { o3: 1 }, quantity: 2 }));
  lines = addLine(lines, burger, draft('p1', { mods: { o4: 1 } }));
  assert.deepEqual(lines.map(line => [line.productId, line.quantity]), [['p2', 2], ['p1', 3], ['p1', 1]]);
  lines = addLine(lines, burger, draft('p1', { mods: { o3: 1 }, quantity: 4 }));
  assert.equal(lines[1].quantity, 5, 'only 5 left in stock');
  assert.equal(maxFor(burger), 5); assert.equal(maxFor(soda), 20);
  assert.equal(setQuantity(lines, burger, lines[1].id, 99)[1].quantity, 5);
  assert.equal(setQuantity(lines, soda, lines[0].id, 0).length, 2, 'zero removes the line');
  assert.equal(unitsCount(lines, byId), 2 + 5 + 1);
  assert.equal(lineProblem(burger, lines[1]), null, 'the merged line keeps its valid choices');
});

test('cart: what a line needs before it can be ordered', () => {
  assert.equal(lineProblem(burger, { id: 'a', ...draft('p1') }), 'Artesanal: Escolha ao menos 1 opção(ões) em “Ponto”.');
  assert.equal(lineProblem(burger, { id: 'a', ...draft('p1', { mods: { o3: 1 } }) }), null);
  assert.equal(lineProblem(burger, { id: 'a', ...draft('p1', { mods: { o3: 1, o4: 1 } }) }), 'Artesanal: Escolha no máximo 1 opção(ões) em “Ponto”.');
  assert.equal(lineProblem(kilo, { id: 'k', ...draft('p3') }), 'Self-service: informe o peso em kg (ex.: 0,350).');
  assert.equal(lineProblem(kilo, { id: 'k', ...draft('p3', { weight: '0,5' }) }), null);
  assert.equal(lineProblem(soda, { id: 's', ...draft('p2', { quantity: 'abc' }) }), 'Refrigerante: informe uma quantidade válida, com até três casas decimais.');
  assert.equal(lineProblem({ ...soda, stock: { soldOut: true, max: 0, left: null } }, { id: 's', ...draft('p2') }), 'Refrigerante esgotou.');
  assert.equal(selectionError(burger.modifierGroups, { o3: 1 }), null);
  assert.equal(needsChoices(burger), true); assert.equal(needsChoices(kilo), true); assert.equal(needsChoices(soda), false);
});

test('cart: the payload sent to the API carries weight, packaging, remarks and add-ons only when they exist', () => {
  const items = cartItems([{ id: 'a', ...draft('p1', { quantity: 2, mods: { o1: 1, o3: 1 }, withPackaging: true, notes: ' sem cebola ' }) }, { id: 'k', ...draft('p3', { weight: '0,350' }) }, { id: 's', ...draft('p2') }, { id: 'x', ...draft('gone') }], byId);
  assert.deepEqual(items, [
    { productId: 'p1', quantity: 2, weightKg: undefined, withPackaging: true, notes: 'sem cebola', modifiers: [{ optionId: 'o1', quantity: 1 }, { optionId: 'o3', quantity: 1 }] },
    { productId: 'p3', quantity: 1, weightKg: 0.35, withPackaging: undefined, notes: undefined, modifiers: undefined },
    { productId: 'p2', quantity: 1, weightKg: undefined, withPackaging: undefined, notes: undefined, modifiers: undefined },
  ]);
});

test('cart saved on the device is reconciled with the menu of today', () => {
  const lines = [{ id: 'a', ...draft('p1', { quantity: 9 }) }, { id: 'b', ...draft('gone') }, { id: 'c', ...draft('p2') }, { id: 'd', ...draft('p4') }];
  const menu = { ...byId, p4: { id: 'p4', name: 'Acabou', price: '5', stock: { soldOut: true, max: 0, left: null } } };
  const result = reconcile(lines, menu);
  assert.deepEqual(result.lines.map(line => [line.productId, line.quantity]), [['p1', 5], ['p2', 1]]);
  assert.deepEqual(result.dropped, ['Um item', 'Acabou']);
});

test('cart storage: garbage in the browser storage never breaks the page', () => {
  assert.deepEqual(readLines(null), []);
  assert.deepEqual(readLines('{not json'), []);
  assert.deepEqual(readLines('{"a":1}'), []);
  const good = readLines(JSON.stringify([{ id: 'a', productId: 'p1', quantity: 2, mods: { o1: 1, bad: -2, worse: 'x' }, notes: 'x'.repeat(500), weight: 3, withPackaging: 'yes' }, { nope: true }]));
  assert.equal(good.length, 1);
  assert.deepEqual([good[0].mods, good[0].notes.length, good[0].weight, good[0].withPackaging], [{ o1: 1 }, 200, '', false]);
});

test('messages: every business problem has a sentence for the customer', () => {
  const money = value => `R$ ${value.toFixed(2).replace('.', ',')}`;
  assert.equal(problemMessage({ code: 'COUPON_MIN_ORDER', minOrder: 80 }, money), 'Este cupom vale para pedidos a partir de R$ 80,00.');
  assert.equal(problemMessage({ code: 'BELOW_DELIVERY_MINIMUM', minOrder: 30 }, money), 'Pedido mínimo para entrega: R$ 30,00.');
  assert.match(problemMessage({ code: 'INSUFFICIENT_STOCK' }, money), /acabou/);
  assert.equal(problemMessage({ code: 'SOMETHING_NEW' }, money), 'Confira os dados do pedido.');
  assert.match(friendly(new Error('network')), /Não foi possível comunicar/);
});

test('banner: slides come from the restaurant data and the table never promises delivery', () => {
  const pizza = { id: 'z1', name: 'Pizza', price: '40.00', promoPrice: '30.00' };
  const starred = { id: 'z2', name: 'Casa', price: '20.00', favorite: true };
  const gone = { id: 'z3', name: 'Acabou', price: '10.00', favorite: true, stock: { soldOut: true, max: 0, left: null } };
  const data = {
    restaurant: { name: 'Bistrô', tagline: 'Sabor de casa' }, subtitle: 'Receba em casa!', categories: [{ products: [pizza, starred, gone] }],
    fulfillment: { allowDelivery: true, allowPickup: true, freeDeliveryMin: 90, estimatedTime: true, deliveryMinutes: 45 }, loyalty: { enabled: true, cashbackPercent: 5 },
  };
  const store = buildSlides(data, { table: false });
  assert.deepEqual(store.map(slide => slide.kind), ['main', 'offers', 'loyalty', 'delivery']);
  assert.equal(store[0].subline, 'Receba em casa!');
  assert.equal(store[2].title, 'Ganhe 5% de volta');
  assert.match(store[3].subline, /R\$ 90,00.*45 min/);
  const table = buildSlides(data, { table: true });
  assert.deepEqual(table.map(slide => slide.kind), ['main', 'offers', 'loyalty']);
  assert.equal(table[0].subline, 'Faça seu pedido direto da mesa');
  assert.deepEqual(buildSlides({ ...data, loyalty: null, categories: [] , fulfillment: { ...data.fulfillment, freeDeliveryMin: 0 } }, { table: false }).map(slide => slide.kind), ['main']);
  assert.deepEqual(featuredProducts([gone, pizza, starred]).map(product => product.id), ['z2', 'z1'], 'starred first, then offers; sold-out items never lead');
});

test('account: the session kept on the device, the cashback meter and "order again"', () => {
  const now = Date.UTC(2026, 11, 2);
  const stored = JSON.stringify(newSession('t'.repeat(40), 12, now));
  assert.equal(readSession(stored, now + 3_600_000)?.token, 't'.repeat(40));
  assert.equal(readSession(stored, now + 13 * 3_600_000), null, 'expired');
  for (const bad of [null, '', '{not json', '{"token":1}', '{"token":"short","expiresAt":9999999999999}']) assert.equal(readSession(bad, now), null);
  assert.deepEqual([50, 100, 0, 250].map(points => redeemProgress({ points, minRedeemPoints: 100 })), [50, 100, 0, 100]);
  assert.equal(redeemProgress({ points: 3, minRedeemPoints: 0 }), 100);
  assert.deepEqual(['COMPLETED', 'DELIVERED', 'CANCELLED', 'REFUSED', 'PREPARING', 'AWAITING_ACCEPTANCE'].map(orderStateTone), ['ok', 'ok', 'bad', 'bad', 'wait', 'wait']);

  const menu = {
    a: { id: 'a', name: 'Refrigerante', price: '7.00', stock: { soldOut: false, max: 3, left: 3 } }, b: { id: 'b', name: 'Artesanal', price: '30.00', modifierGroups: [{ id: 'g', name: 'Ponto', minSelect: 1, maxSelect: 1, options: [] }] },
    c: { id: 'c', name: 'Acabou', price: '9.00', stock: { soldOut: true, max: 0, left: null } }, d: { id: 'd', name: 'Pastel', price: '8.00' },
  };
  const plan = reorderPlan([
    { productId: 'a', name: 'Refrigerante', quantity: '5', choices: false }, { productId: 'b', name: 'Artesanal', quantity: '1', choices: true }, { productId: 'c', name: 'Acabou', quantity: '1', choices: false },
    { productId: 'gone', name: 'Saiu do cardápio', quantity: '2', choices: false }, { productId: 'd', name: 'Pastel', quantity: '2', choices: false }, { productId: 'd', name: 'Pastel', quantity: '1', choices: false },
  ], menu);
  assert.deepEqual(plan.add.map(entry => [entry.product.id, entry.quantity]), [['a', 3], ['d', 3]], 'quantities respect the stock; the same product is merged');
  assert.deepEqual(plan.choose, ['Artesanal'], 'items with options are chosen again by the customer');
  assert.deepEqual(plan.missing, ['Acabou', 'Saiu do cardápio']);
});
