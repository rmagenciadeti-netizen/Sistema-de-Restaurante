import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidPixKey, marginSimulation, moveShelf, parseMenuLayout, replaceDaySlots, scaleBarcodeExample, serializeMenuLayout, shelfOrder } from './settings-helpers.ts';

test('scale barcode example follows prefix + code + value + EAN check digit', () => {
  const example = scaleBarcodeExample({ prefix: '2', codeLength: 6, barcodeLength: 13, saleType: 'WEIGHT' }, 123, 1.25);
  assert.equal(example?.barcode.length, 13);
  assert.equal(example?.code, '000123');
  assert.equal(example?.amount, '01250');
  assert.equal(scaleBarcodeExample({ prefix: '2', codeLength: 6, barcodeLength: 9, saleType: 'WEIGHT' }, 1, 1), null);
  assert.equal(scaleBarcodeExample({ prefix: '2', codeLength: 3, barcodeLength: 12, saleType: 'PRICE' }, 1234, 1), null);
});

test('menu layout export/import keeps only known items', () => {
  const text = serializeMenuLayout(['/a', '/gone']);
  assert.deepEqual(parseMenuLayout(text, ['/a', '/b']), ['/a']);
  assert.equal(parseMenuLayout('{"x":1}', ['/a']), null);
  assert.equal(parseMenuLayout('nope', ['/a']), null);
});

test('margin simulation and day slot replacement', () => {
  assert.deepEqual(marginSimulation(10, 150), { price: 25, profit: 15 });
  const slots = replaceDaySlots([{ day: 1, start: '10:00', end: '12:00' }, { day: 2, start: '10:00', end: '12:00' }], 1, [{ day: 9, start: '18:00', end: '20:00' }, { day: 1, start: '08:00', end: '09:00' }]);
  assert.deepEqual(slots.map(slot => `${slot.day}${slot.start}`), ['108:00', '118:00', '210:00']);
});

test('foreign totals convert only configured currencies', async () => {
  const { foreignTotals } = await import('./settings-helpers.ts');
  assert.deepEqual(foreignTotals(100, { usdRate: 0, pesoRate: 0 }), []);
  assert.deepEqual(foreignTotals(55, { usdRate: 5.5, pesoRate: 0 }).map(row => [row.code, row.value]), [['USD', '10.00']]);
  const both = foreignTotals(10, { usdRate: 5, pesoRate: 180 });
  assert.deepEqual(both.map(row => row.code), ['USD', 'ARS']);
  assert.equal(both[0].value, '2.00');
});

test('pix key: the five kinds banks accept, the same rule the API uses to make the code', () => {
  for (const good of ['', '  ', '529.982.247-25', '52998224725', '11.222.333/0001-81', 'contato@restaurante.com.br', '+55 (11) 99999-8888', '+5511999998888', '123e4567-e12b-12d1-a456-426655440000']) assert.equal(isValidPixKey(good), true, `"${good}"`);
  for (const bad of ['11999998888', '123.456.789-00', '11.222.333/0001-80', 'sem-arroba', '+1 555 0100', 'x'.repeat(78)]) assert.equal(isValidPixKey(bad), false, `"${bad}"`);
});

test('store shelves: the chosen order first, the rest alphabetical, and one step at a time', () => {
  const categories = [{ id: 'a', name: 'Bebidas' }, { id: 'b', name: 'Pizzas' }, { id: 'c', name: 'Açaí' }, { id: 'd', name: 'Burgers' }];
  assert.deepEqual(shelfOrder(categories, []).map(item => item.id), ['c', 'a', 'd', 'b'], 'nothing chosen: alphabetical');
  const ordered = shelfOrder(categories, ['d', 'ghost', 'b']);
  assert.deepEqual(ordered.map(item => item.id), ['d', 'b', 'c', 'a'], 'unknown ids are ignored; the ones not placed follow alphabetically');
  assert.deepEqual(moveShelf(ordered, 'b', -1), ['b', 'd', 'c', 'a']);
  assert.deepEqual(moveShelf(ordered, 'a', 1), ['d', 'b', 'c', 'a'], 'the last one cannot go further down');
  assert.deepEqual(moveShelf(ordered, 'd', -1), ['d', 'b', 'c', 'a'], 'the first one cannot go further up');
  assert.deepEqual(moveShelf(ordered, 'zzz', 1), ['d', 'b', 'c', 'a'], 'a shelf that does not exist changes nothing');
});

test('PDV model defaults to CLASSIC and brand logos fall back to the store logo', async () => {
  const { pdvModelOf, brandLogoKind, brandPlacementOn } = await import('./settings-helpers.ts');
  assert.equal(pdvModelOf(null), 'CLASSIC', 'no saved model keeps the original PDV');
  assert.equal(pdvModelOf({ pdv: { model: 'CLASSIC' } }), 'CLASSIC');
  assert.equal(pdvModelOf({ pdv: { model: 'PREMIUM' } }), 'PREMIUM');
  assert.equal(brandLogoKind('PDV', undefined), null);
  assert.equal(brandLogoKind('PDV', { LOGO: 1 }), 'LOGO', 'no PDV logo: uses the store logo');
  assert.equal(brandLogoKind('PDV', { LOGO: 1, PDV_LOGO: 2 }), 'PDV_LOGO');
  assert.equal(brandLogoKind('RECEIPT', { LOGO: 1, PDV_LOGO: 2 }), 'LOGO', 'a PDV-only logo never leaks into the receipt');
  assert.equal(brandLogoKind('FISCAL', { FISCAL_LOGO: 3 }), 'FISCAL_LOGO');
  assert.equal(brandPlacementOn(undefined, 'STORE'), true);
  assert.equal(brandPlacementOn({ logoOnStore: false }, 'STORE'), false);
  assert.equal(brandPlacementOn({ logoOnStore: false }, 'MENU'), true);
});

test('global visual identity: crown default, chef hat and robot kept, custom falls back when nothing is uploaded', async () => {
  const { brandIdentityOf, brandLogoKind, brandPlacementOn } = await import('./settings-helpers.ts');
  assert.equal(brandIdentityOf(null, null), 'CROWN');
  assert.equal(brandIdentityOf({ identity: 'CROWN' }, null), 'CROWN');
  assert.equal(brandIdentityOf({ identity: 'CHEF' }, null), 'CHEF', 'the original chef hat stays selectable without any upload');
  assert.equal(brandIdentityOf({ identity: 'ROBOT' }, null), 'ROBOT', 'the RM robot stays selectable without any upload');
  assert.equal(brandIdentityOf({ identity: 'CUSTOM' }, { CUSTOM_LOGO: 7 }), 'CUSTOM');
  assert.equal(brandIdentityOf({ identity: 'CUSTOM' }, { LOGO: 3 }), 'CUSTOM', 'an earlier store logo serves the custom identity');
  assert.equal(brandIdentityOf({ identity: 'CUSTOM' }, {}), 'CROWN', 'custom without any upload never leaves the mark empty');
  assert.equal(brandIdentityOf({ identity: 'GARBAGE' }, null), 'CROWN', 'unknown values fall back to the crown');
  assert.equal(brandLogoKind('PDV', { LOGO: 1, CUSTOM_LOGO: 5 }, 'CUSTOM'), 'CUSTOM_LOGO', 'custom identity prefers its own upload');
  assert.equal(brandLogoKind('PDV', { LOGO: 1 }, 'CUSTOM'), 'LOGO', 'custom identity without CUSTOM_LOGO uses the store logo');
  assert.equal(brandLogoKind('RECEIPT', { LOGO: 1, CUSTOM_LOGO: 5 }, 'CROWN'), 'LOGO', 'without the custom identity the upload does not change receipts');
  assert.equal(brandLogoKind('RECEIPT', { LOGO: 1, CUSTOM_LOGO: 5, RECEIPT_LOGO: 2 }, 'CUSTOM'), 'RECEIPT_LOGO', 'a role-specific slot always wins');
  assert.equal(brandPlacementOn({ identity: 'ROBOT', logoOnPdv: false }, 'PDV'), false, 'placement toggles ignore the identity field');
});
