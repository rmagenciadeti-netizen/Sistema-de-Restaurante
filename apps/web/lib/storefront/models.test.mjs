import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { BANNER_MODELS, BANNER_SLOTS, DEFAULT_HERO, firstFreeSlot, heroPictures, MODEL_GROUPS, modelImage, modelsOf, modelThumb, slotName } from './models.ts';
import { buildSlides, withBannerSlides } from './slides.ts';

const folder = new URL('../../public/store-models/', import.meta.url);

// Width and height of a JPEG, read from its start-of-frame marker.
function jpegSize(data) {
  assert.deepEqual([...data.subarray(0, 3)], [0xff, 0xd8, 0xff], 'a JPEG: the API checks this signature');
  for (let at = 2; at + 9 < data.length;) {
    if (data[at] !== 0xff) { at += 1; continue; }
    const marker = data[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
    at += 2 + data.readUInt16BE(at + 2);
  }
  throw new Error('no frame header');
}

test('banner models: every model has its banner and its preview, in the size the store and the API expect, and nothing else is shipped', () => {
  const ids = BANNER_MODELS.map(model => model.id);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  assert.ok(ids.every(id => /^[a-z]+(?:-[a-z]+)*$/.test(id)), 'ids are safe file names');
  for (const model of BANNER_MODELS) {
    assert.ok(model.name.trim().length > 3, `${model.id} has a name`);
    assert.ok(MODEL_GROUPS.includes(model.group), `${model.id} is in a known group`);
    const banner = readFileSync(new URL(`${model.id}.jpg`, folder));
    assert.deepEqual(jpegSize(banner), { width: 1200, height: 420 }, `${model.id} banner size`);
    assert.ok(banner.length <= 250 * 1024, `${model.id} stays well under the API limit of 300 KB (${banner.length} bytes)`);
    const thumb = readFileSync(new URL(`${model.id}-thumb.jpg`, folder));
    assert.deepEqual(jpegSize(thumb), { width: 360, height: 126 }, `${model.id} preview size`);
    assert.ok(thumb.length <= 30 * 1024, `${model.id} preview is light`);
  }
  const expected = ids.flatMap(id => [`${id}.jpg`, `${id}-thumb.jpg`]).sort();
  assert.deepEqual(readdirSync(folder).sort(), expected, 'no file without a model, no model without a file');
  assert.ok(statSync(new URL(`${DEFAULT_HERO.split('/').pop()}`, folder)).size > 0, 'the default picture of the top is one of the files');
});

test('banner models: the gallery groups them, with the pastry shop first', () => {
  assert.equal(MODEL_GROUPS[0], 'Pastelaria');
  assert.ok(modelsOf('Pastelaria').length >= 7);
  assert.equal(modelsOf('all').length, BANNER_MODELS.length);
  assert.ok(MODEL_GROUPS.every(group => modelsOf(group).length > 0), 'no empty group');
  assert.deepEqual(BANNER_MODELS.slice(0, 7).map(model => model.group), Array(7).fill('Pastelaria'), 'the pastry models come first in the list');
  assert.equal(modelImage('pastel-queijo'), '/store-models/pastel-queijo.jpg');
  assert.equal(modelThumb('pastel-queijo'), '/store-models/pastel-queijo-thumb.jpg');
  assert.equal(DEFAULT_HERO, modelImage('ambiente'));
});

test('banners: five slots, the first is the cover, and a new picture goes to the first slot that is free', () => {
  assert.deepEqual(BANNER_SLOTS.map(slotName), ['Capa', 'Banner 2', 'Banner 3', 'Banner 4', 'Banner 5']);
  assert.equal(firstFreeSlot({}), 'COVER');
  assert.equal(firstFreeSlot({ COVER: 'x', BANNER3: 'x' }), 'BANNER2', 'fills the gap before going on');
  assert.equal(firstFreeSlot({ COVER: 'x', BANNER2: 'x', BANNER3: 'x', BANNER4: 'x' }), 'BANNER5');
  assert.equal(firstFreeSlot({ COVER: 'x', BANNER2: 'x', BANNER3: 'x', BANNER4: 'x', BANNER5: 'x' }), null, 'the five are in use');
  assert.equal(firstFreeSlot({ COVER: undefined, BANNER2: 'x' }), 'COVER', 'a removed slot is free again');
});

test('the top of the store: the restaurant\'s banners, else a product photo, else the neutral default', () => {
  assert.deepEqual(heroPictures(['a.jpg', 'b.jpg'], 'product.jpg'), ['a.jpg', 'b.jpg'], 'banners win over a product photo');
  assert.deepEqual(heroPictures([], 'product.jpg'), ['product.jpg']);
  assert.deepEqual(heroPictures([], null), [DEFAULT_HERO], 'a store with no picture at all still looks finished');
});

test('the carousel has a slide for every banner: the main message repeats over the extra pictures', () => {
  const data = {
    restaurant: { name: 'Nosso Sabor Pastelaria', slug: 'nosso-sabor' }, subtitle: '', loyalty: null, categories: [],
    fulfillment: { allowDelivery: true, allowPickup: true, estimatedTime: false, freeDeliveryMin: 50, deliveryMinutes: 40, pickupMinutes: 20 },
  };
  const slides = buildSlides(data, { table: false });
  assert.deepEqual(slides.map(slide => slide.kind), ['main', 'delivery']);
  assert.equal(withBannerSlides(slides, 0), slides, 'no banners: untouched');
  assert.equal(withBannerSlides(slides, 2), slides, 'as many pictures as messages: untouched');
  const five = withBannerSlides(slides, 5);
  assert.deepEqual(five.map(slide => slide.kind), ['main', 'delivery', 'main', 'main', 'main']);
  assert.equal(five[2], slides[0], 'the same message, over the next picture');
  assert.equal(slides.length, 2, 'the original list is not changed');
  assert.deepEqual(withBannerSlides([], 3), [], 'nothing to repeat');
});
