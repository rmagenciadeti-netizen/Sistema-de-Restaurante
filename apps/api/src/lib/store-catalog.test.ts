import test from 'node:test';
import assert from 'node:assert/strict';
import { DiscountType, Prisma } from '@prisma/client';
import { bestPromotion, effectiveUnitPrice } from './promotions';
import { categoryImageProduct, formatCompanyAddress, loyaltyView, stockView } from './store-catalog';
import { parseSettings } from './settings';

const dec = (value: number | string) => new Prisma.Decimal(value);
const stock = (over: Partial<Parameters<typeof stockView>[0]> = {}) => stockView({ stockControlled: true, stockQuantity: dec(10), stockMin: null, allowFractionalQuantity: false, ...over });

test('stock view: products without stock control are always available up to the line limit', () => {
  assert.deepEqual(stockView({ stockControlled: false, stockQuantity: dec(0), stockMin: null, allowFractionalQuantity: false }), { soldOut: false, max: 20, left: null });
});

test('stock view: sold out at zero or below one whole unit, never above the line limit, exact stock only when running low', () => {
  assert.equal(stock({ stockQuantity: dec(0) }).soldOut, true);
  assert.equal(stock({ stockQuantity: dec(-2) }).soldOut, true);
  assert.equal(stock({ stockQuantity: dec('0.5') }).soldOut, true, 'half a unit cannot be sold when fractions are not allowed');
  assert.deepEqual(stock({ stockQuantity: dec('0.5'), allowFractionalQuantity: true }), { soldOut: false, max: 0.5, left: 0.5 });
  assert.deepEqual(stock({ stockQuantity: dec(500) }), { soldOut: false, max: 20, left: null });
  assert.deepEqual(stock({ stockQuantity: dec(2) }), { soldOut: false, max: 2, left: 2 });
  assert.deepEqual(stock({ stockQuantity: dec(8), stockMin: dec(8) }), { soldOut: false, max: 8, left: 8 }, 'the product minimum stock raises the "running low" threshold');
  assert.equal(stock({ stockQuantity: dec(9), stockMin: dec(8) }).left, null);
});

test('category image: favorite first, then best seller, then name; products without photo never lend their picture', () => {
  const product = (id: string, name: string, over: Partial<{ favorite: boolean; bestSeller: boolean; imageVersion: number | null }> = {}) => ({ id, name, favorite: false, bestSeller: false, imageVersion: 1, ...over });
  assert.equal(categoryImageProduct([]), null);
  assert.equal(categoryImageProduct([product('a', 'A', { imageVersion: null })]), null);
  assert.deepEqual(categoryImageProduct([product('b', 'B', { imageVersion: 5 }), product('a', 'A', { imageVersion: 4 })]), { id: 'a', version: 4 });
  assert.equal(categoryImageProduct([product('a', 'A'), product('b', 'B', { bestSeller: true })])!.id, 'b');
  assert.equal(categoryImageProduct([product('a', 'A', { bestSeller: true }), product('b', 'B', { favorite: true }), product('c', 'C', { favorite: true, imageVersion: null })])!.id, 'b');
});

test('company address: only what was filled in, in the usual Brazilian order', () => {
  assert.equal(formatCompanyAddress({ address: 'Av. Principal', number: '1234', district: 'Centro', city: 'Sua Cidade', state: 'sp' }), 'Av. Principal, 1234 - Centro - Sua Cidade/SP');
  assert.equal(formatCompanyAddress({ address: 'Rua A', number: '', district: '', city: '', state: '' }), 'Rua A');
  assert.equal(formatCompanyAddress({ address: '', number: '', district: '', city: 'Recife', state: '' }), 'Recife');
  assert.equal(formatCompanyAddress({ address: '', number: '', district: '', city: '', state: '' }), '');
});

test('loyalty view: cashback percentage is points per real times what a point is worth', () => {
  assert.deepEqual(loyaltyView({ enabled: true, pointsPerReal: 1, redeemValuePerPoint: 0.05, minRedeemPoints: 100, validityDays: 0, couponValidDays: 30 }), { enabled: true, pointsPerReal: 1, valuePerPoint: 0.05, minRedeemPoints: 100, cashbackPercent: 5 });
  assert.equal(loyaltyView({ enabled: true, pointsPerReal: 2, redeemValuePerPoint: 0.025, minRedeemPoints: 10, validityDays: 0, couponValidDays: 30 }).cashbackPercent, 5);
  assert.equal(loyaltyView({ enabled: true, pointsPerReal: 0, redeemValuePerPoint: 0.05, minRedeemPoints: 10, validityDays: 0, couponValidDays: 30 }).enabled, false, 'no points earned: nothing to advertise');
  assert.equal(loyaltyView({ enabled: false, pointsPerReal: 1, redeemValuePerPoint: 0.05, minRedeemPoints: 10, validityDays: 0, couponValidDays: 30 }).enabled, false);
});

test('promotions: the cheapest live promotion wins and is named; expired or foreign ones are ignored', () => {
  const now = new Date('2026-12-02T12:00:00Z');
  const promotion = (name: string, type: DiscountType, value: number, over: Partial<{ active: boolean; startsAt: Date; endsAt: Date | null; productIds: string[] }> = {}) =>
    ({ name, type, value: dec(value), startsAt: new Date('2026-12-01T00:00:00Z'), endsAt: null, active: true, productIds: ['p1'], ...over });
  const all = [promotion('10%', DiscountType.PERCENT, 10), promotion('R$ 5 off', DiscountType.FIXED, 5), promotion('other product', DiscountType.PERCENT, 90, { productIds: ['p2'] }), promotion('expired', DiscountType.PERCENT, 80, { endsAt: new Date('2026-12-01T10:00:00Z') }), promotion('off', DiscountType.PERCENT, 70, { active: false })];
  const result = bestPromotion('p1', dec(40), all, now);
  assert.equal(result.price.toString(), '35');
  assert.equal(result.promotion?.name, 'R$ 5 off');
  assert.equal(bestPromotion('p9', dec(40), all, now).promotion, null);
  assert.equal(effectiveUnitPrice('p1', dec(40), all, now).toString(), '35', 'the order engine keeps charging the same price');
  assert.equal(effectiveUnitPrice('p1', dec(3), [promotion('big', DiscountType.FIXED, 50)], now).toString(), '0', 'never below zero');
});

test('store settings: the new storefront texts default to empty and are trimmed and limited', () => {
  const defaults = parseSettings({}).store;
  assert.deepEqual([defaults.headline, defaults.subtitle, defaults.about], ['', '', '']);
  assert.equal(parseSettings({ store: { headline: '  Sabor Incomparável!  ' } }).store.headline, 'Sabor Incomparável!');
  assert.equal(parseSettings({ store: { headline: 'x'.repeat(61), brandColor: '#112233' } }).store.brandColor, '#b89235', 'an invalid section falls back to its defaults as a whole');
});
