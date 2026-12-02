import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { saveSettingsSection } from '../lib/settings';
import { BANNER_KINDS, bannersOf, isStoreImageKind } from '../lib/store-images';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Its own file: its own process, its own rate limiter.
const enabled = process.env.RUN_DB_TESTS === '1';
const suffix = () => randomBytes(4).toString('hex');

// A tiny JPEG (signature only is checked) whose content can be told apart by `shade`.
const jpeg = (shade: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, shade)]);
const asUrl = (data: Buffer) => `data:image/jpeg;base64,${data.toString('base64')}`;

test('store images: kinds are a closed list and the first banner is the old cover', () => {
  assert.deepEqual([...BANNER_KINDS], ['COVER', 'BANNER2', 'BANNER3', 'BANNER4', 'BANNER5']);
  for (const kind of ['LOGO', 'COVER', 'BANNER2', 'BANNER5']) assert.equal(isStoreImageKind(kind), true, kind);
  for (const kind of ['BANNER', 'BANNER1', 'BANNER6', 'banner2', 'cover', '', 'LOGO ', 'COVER;DROP']) assert.equal(isStoreImageKind(kind), false, kind);
  const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 0, minutes));
  assert.deepEqual(bannersOf([{ kind: 'BANNER3', updatedAt: at(3) }, { kind: 'LOGO', updatedAt: at(9) }, { kind: 'COVER', updatedAt: at(1) }, { kind: 'OTHER', updatedAt: at(7) }]), [{ kind: 'COVER', version: at(1).getTime() }, { kind: 'BANNER3', version: at(3).getTime() }], 'carousel order, banners only');
});

test('store banners: the restaurant keeps up to five pictures for the carousel, shown by the store and by the table menu, each restaurant its own', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'b'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64');
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, route: string, token?: string, body?: unknown) => {
    const response = await fetch(base + route, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const type = response.headers.get('content-type') ?? '';
    return { status: response.status, type, body: (type.includes('json') ? await response.json().catch(() => null) : Buffer.from(await response.arrayBuffer())) as any };
  };
  const id = suffix();
  const makeTenant = async (label: string) => {
    const tenant = await prisma.tenant.create({ data: { name: `${label} ${id}`, slug: `${label.toLowerCase()}-${id}`, status: 'ACTIVE' } });
    const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
    const admin = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Gerente', email: `gerente-${label.toLowerCase()}-${id}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
    const waiter = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Garçom', email: `garcom-${label.toLowerCase()}-${id}@test.local`, passwordHash: 'x', role: UserRole.WAITER } });
    await saveSettingsSection(prisma, tenant.id, 'fulfillment', { allowDelivery: true, allowPickup: true, allowDineIn: true });
    const table = await prisma.restaurantTable.create({ data: { tenantId: tenant.id, unitId: unit.id, label: 'M1', qrToken: `qr-${label.toLowerCase()}-${id}-banners-token` } });
    const sign = (userId: string, role: UserRole) => signAccessToken({ userId, tenantId: tenant.id, unitId: null, role });
    return { tenant, slug: tenant.slug, qr: table.qrToken, admin: sign(admin.id, UserRole.ADMIN), waiter: sign(waiter.id, UserRole.WAITER) };
  };
  const A = await makeTenant('Pastel'); const B = await makeTenant('Pizza');
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.tenant.deleteMany({ where: { id: { in: [A.tenant.id, B.tenant.id] } } });
    await prisma.$disconnect();
  });
  const store = async (T: typeof A) => (await call('GET', `/public/store/${T.slug}`)).body.restaurant;
  const put = (T: typeof A, kind: string, data: Buffer, token = T.admin) => call('PUT', `/settings/store-image/${kind}`, token, { dataUrl: asUrl(data) });

  await t.test('without banners the store has none to show (it falls back to a product photo or the default)', async () => {
    const restaurant = await store(A);
    assert.deepEqual([restaurant.banners, restaurant.coverVersion], [[], null]);
  });

  await t.test('banners are saved in any slot, and the store lists them in slot order with the cover first', async () => {
    assert.equal((await put(A, 'BANNER3', jpeg(3))).status, 200);
    assert.equal((await put(A, 'COVER', jpeg(1))).status, 200);
    assert.equal((await put(A, 'BANNER2', jpeg(2))).status, 200);
    const restaurant = await store(A);
    assert.deepEqual(restaurant.banners.map((banner: any) => banner.kind), ['COVER', 'BANNER2', 'BANNER3'], 'the order of the slots, not of the uploads');
    assert.ok(restaurant.banners.every((banner: any) => Number.isInteger(banner.version) && banner.version > 0));
    assert.equal(restaurant.coverVersion, restaurant.banners[0].version, 'the cover is still reported as before');
    const settings = await call('GET', '/settings', A.admin);
    assert.deepEqual(Object.keys(settings.body.storeImages).sort(), ['BANNER2', 'BANNER3', 'COVER'], 'the settings screen knows which slots are filled');
  });

  await t.test('each banner is served publicly as the picture that was saved, and the settings screen can read it back', async () => {
    for (const [kind, shade] of [['COVER', 1], ['BANNER2', 2], ['BANNER3', 3]] as const) {
      const served = await call('GET', `/public/store/${A.slug}/image/${kind}`);
      assert.equal(served.status, 200, kind);
      assert.equal(served.type, 'image/jpeg');
      assert.ok(served.body.equals(jpeg(shade)), `${kind} serves its own bytes`);
      assert.equal((await call('GET', `/settings/store-image/${kind}`, A.waiter)).body.dataUrl, asUrl(jpeg(shade)));
    }
    assert.equal((await call('GET', `/public/store/${A.slug}/image/BANNER4`)).status, 404, 'an empty slot is not served');
  });

  await t.test('the QR menu of a table carries the same banners', async () => {
    const menu = await call('GET', `/public/tables/${A.qr}/menu`);
    assert.equal(menu.status, 200, JSON.stringify(menu.body));
    assert.deepEqual(menu.body.profile.banners.map((banner: any) => banner.kind), ['COVER', 'BANNER2', 'BANNER3']);
  });

  await t.test('only the five slots exist, only managers change them, and a picture is checked like any upload', async () => {
    for (const kind of ['BANNER', 'BANNER1', 'BANNER6', 'banner2', 'COVER2']) assert.equal((await put(A, kind, jpeg(9))).status, 404, kind);
    assert.equal((await call('GET', `/public/store/${A.slug}/image/BANNER6`)).status, 404);
    assert.equal((await put(A, 'BANNER4', jpeg(4), A.waiter)).status, 403, 'a waiter cannot change the store');
    assert.equal((await call('PUT', '/settings/store-image/BANNER4', undefined, { dataUrl: asUrl(jpeg(4)) })).status, 401);
    assert.equal((await call('PUT', '/settings/store-image/BANNER4', A.admin, { dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })).status, 400, 'svg could carry scripts');
    assert.equal((await call('PUT', '/settings/store-image/BANNER4', A.admin, { dataUrl: asUrl(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(301 * 1024, 1)])) })).status, 400, 'over 300 KB');
    assert.equal((await call('GET', `/public/store/${A.slug}/image/BANNER4`)).status, 404, 'nothing was saved by the rejected ones');
    assert.equal((await put(A, 'BANNER2', jpeg(22))).status, 200, 'a slot can be replaced');
    assert.ok((await call('GET', `/public/store/${A.slug}/image/BANNER2`)).body.equals(jpeg(22)));
    assert.equal((await store(A)).banners.length, 3, 'replacing does not add');
  });

  await t.test('a restaurant never sees or changes the banners of another one', async () => {
    assert.deepEqual((await store(B)).banners, []);
    assert.equal((await call('GET', `/public/store/${B.slug}/image/COVER`)).status, 404, 'the slug decides whose picture it is');
    assert.equal((await call('GET', '/settings/store-image/COVER', B.admin)).status, 404);
    assert.equal((await call('DELETE', '/settings/store-image/BANNER2', B.admin)).status, 200, 'removing a slot that is empty is harmless');
    assert.equal((await store(A)).banners.length, 3, 'and it did not touch the other restaurant');
    assert.equal((await put(B, 'COVER', jpeg(77))).status, 200);
    assert.ok((await call('GET', `/public/store/${B.slug}/image/COVER`)).body.equals(jpeg(77)));
    assert.ok((await call('GET', `/public/store/${A.slug}/image/COVER`)).body.equals(jpeg(1)), 'each one keeps its own');
  });

  await t.test('removing a banner takes it out of the carousel and of the public address', async () => {
    assert.equal((await call('DELETE', '/settings/store-image/BANNER2', A.admin)).status, 200);
    assert.deepEqual((await store(A)).banners.map((banner: any) => banner.kind), ['COVER', 'BANNER3']);
    assert.equal((await call('GET', `/public/store/${A.slug}/image/BANNER2`)).status, 404);
    assert.equal((await call('DELETE', '/settings/store-image/BANNER3', A.waiter)).status, 403);
    const audited = await prisma.auditLog.findMany({ where: { tenantId: A.tenant.id, action: { in: ['STORE_IMAGE_SET', 'STORE_IMAGE_REMOVED'] } }, select: { action: true, entityId: true } });
    assert.ok(audited.some(entry => entry.action === 'STORE_IMAGE_SET' && entry.entityId === 'BANNER3') && audited.some(entry => entry.action === 'STORE_IMAGE_REMOVED' && entry.entityId === 'BANNER2'), 'every change leaves a trace');
  });
});
