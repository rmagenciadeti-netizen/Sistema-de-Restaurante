import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanAddress, paymentWord, pickAmbiguous, pickOne, pickOptions, quantityIn, scoreProducts, similar, weightIn } from './local';
import type { MenuGroup, MenuProduct } from './tools/menu';

// Pure helpers of the deterministic seller (lib/whatsapp-agent/local.ts). No database, no model: what the customer typed and how it is read.
const group = (id: string, name: string, min: number, max: number, options: { id: string; name: string; price: number }[]): MenuGroup => ({ id, name, min, max, options });
const product = (over: Partial<MenuProduct> & { id: string; name: string }): MenuProduct => ({
  description: null, category: 'Outros', price: 10, promo: null, byWeight: false, fractional: false, available: true, packaging: false, isCombo: false,
  groups: [], allowIngredientRemoval: false, allowIngredientSubstitution: false, recipeIngredients: [], ...over,
});
const pastel = product({
  id: 'p1', name: 'Pastel', category: 'Pastéis',
  groups: [group('g1', 'Sabor', 1, 1, [{ id: 'o1', name: 'Carne', price: 0 }, { id: 'o2', name: 'Queijo', price: 0 }]), group('g2', 'Adicionais', 0, 2, [{ id: 'o3', name: 'Queijo extra', price: 4 }, { id: 'o4', name: 'Bacon', price: 5 }])],
});
const lata = product({ id: 'p2', name: 'Coca-Cola Lata', category: 'Bebidas', price: 6 });
const doisLitros = product({ id: 'p3', name: 'Coca-Cola 2L', category: 'Bebidas', price: 12 });

test('similar: singular/plural, gender and typos in the tail are the same word', () => {
  assert.equal(similar('pastel', 'pasteis'), true);
  assert.equal(similar('carne', 'carnes'), true);
  assert.equal(similar('queijo', 'queijos'), true);
  assert.equal(similar('hamburguer', 'hamburgueres'), true);
  assert.equal(similar('pastel', 'queijo'), false);
  assert.equal(similar('coca', 'suco'), false);
});

test('scoreProducts/pickOne/pickAmbiguous: name wins, option alone points to the product only when unique', () => {
  const named = scoreProducts([pastel, lata, doisLitros], ['pastel']);
  assert.equal(pickOne(named)?.id, 'p1'); assert.equal(named[0].nameHits, 1);
  const byFlavor = scoreProducts([pastel, lata, doisLitros], ['queijo']);
  assert.equal(pickOne(byFlavor), null, 'sabor sozinho não é nome de produto');
  assert.equal(byFlavor[0].product.id, 'p1');
  const drink = scoreProducts([pastel, lata, doisLitros], ['coca']);
  assert.equal(pickOne(drink), null, 'duas Coca empatadas: precisa perguntar qual');
  assert.deepEqual(pickAmbiguous(drink).map(item => item.id).sort(), ['p2', 'p3']);
  assert.equal(scoreProducts([pastel], ['xyz']).length, 0);
});

test('pickOptions: all words of the option must match (Queijo ≠ Queijo extra) and a number picks the nth option', () => {
  const flavors = pastel.groups[0]; const addons = pastel.groups[1];
  assert.deepEqual(pickOptions(flavors, ['carne'], 'carne').map(option => option.name), ['Carne']);
  assert.deepEqual(pickOptions(flavors, ['queijo'], 'queijo').map(option => option.name), ['Queijo']);
  assert.deepEqual(pickOptions(addons, ['queijo'], 'queijo').map(option => option.name), [], 'não confunde Queijo com Queijo extra');
  assert.deepEqual(pickOptions(addons, ['queijo', 'extra'], 'queijo extra').map(option => option.name), ['Queijo extra']);
  assert.deepEqual(pickOptions(flavors, [], '2').map(option => option.name), ['Queijo']);
});

test('quantityIn/weightIn: digits, number words and kilos as people write them', () => {
  assert.equal(quantityIn(['quero', 'dois', 'pastel']), 2);
  assert.equal(quantityIn(['um']), 1);
  assert.equal(quantityIn(['3']), 3);
  assert.equal(quantityIn(['pastel']), null);
  assert.equal(weightIn('1 kg', '1 kg'), 1);
  assert.equal(weightIn('meio quilo', 'meio quilo'), 0.5);
  assert.equal(weightIn('0,5', '0 5'), 0.5);
  assert.equal(weightIn('dois', 'dois'), null);
});

test('paymentWord e cleanAddress: forma de pagamento e endereço como o cliente escreve', () => {
  assert.equal(paymentWord('quero pagar no pix'), 'pix');
  assert.equal(paymentWord('vou de cartao de credito'), 'crédito');
  assert.equal(paymentWord('em dinheiro troco para 50'), 'dinheiro');
  assert.equal(paymentWord('tem taxa'), null);
  assert.equal(cleanAddress('meu endereço é Rua A, 10, Centro'), 'Rua A, 10, Centro');
  assert.equal(cleanAddress('moro na Rua B, 20, Jardim Norte'), 'Rua B, 20, Jardim Norte');
  assert.equal(cleanAddress('Rua C, 30'), 'Rua C, 30');
});
