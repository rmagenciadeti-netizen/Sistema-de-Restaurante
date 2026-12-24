import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import { saveSettingsSection } from '../lib/settings';

// Homologação da publicação de produtos na Loja Virtual (critério: marcado → aparece no catálogo público;
// desmarcado → não aparece; atualizações mantêm o estado). Roda contra um POSTGRES real (RUN_DB_TESTS=1).
const enabled = process.env.RUN_DB_TESTS === '1';

test('loja virtual: publicar, retirar, republicar e atualizar um produto mantém consistência com o catálogo público', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'l'.repeat(32);
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async <T = any>(method: string, route: string, token?: string, body?: unknown) => {
    const response = await fetch(base + route, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: (response.status === 204 ? null : await response.json().catch(() => null)) as T };
  };

  const tag = randomBytes(5).toString('hex');
  const makeTenant = async (label: string) => {
    const tenant = await prisma.tenant.create({ data: { name: `${label} ${tag}`, slug: `${label.toLowerCase()}-${tag}`, status: 'ACTIVE' } });
    const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
    const adminUser = await prisma.user.create({ data: { tenantId: tenant.id, unitId: unit.id, name: 'Admin', email: `admin-${label.toLowerCase()}-${tag}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
    const table = await prisma.restaurantTable.create({ data: { tenantId: tenant.id, unitId: unit.id, label: 'M1', qrToken: `qr-${label.toLowerCase()}-${tag}-token` } });
    const admin = signAccessToken({ userId: adminUser.id, tenantId: tenant.id, unitId: unit.id, role: UserRole.ADMIN });
    await saveSettingsSection(prisma, tenant.id, 'fulfillment', { allowDelivery: true, allowPickup: true, allowDineIn: true, deliveryFeeMode: 'SINGLE', singleFee: 5 });
    await saveSettingsSection(prisma, tenant.id, 'hours', { mode: 'OPEN', timezone: 'America/Sao_Paulo', weekly: [] });
    return { tenant, unit, adminUser, table, admin };
  };
  const A = await makeTenant('Loja');
  const B = await makeTenant('Outra');
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    for (const t of [A, B]) {
      await prisma.stockMovement.deleteMany({ where: { tenantId: t.tenant.id } });
      await prisma.product.deleteMany({ where: { tenantId: t.tenant.id } });
      await prisma.user.deleteMany({ where: { id: t.adminUser.id } });
      await prisma.restaurantTable.deleteMany({ where: { tenantId: t.tenant.id } });
      await prisma.unit.deleteMany({ where: { id: t.unit.id } });
      await prisma.tenant.deleteMany({ where: { id: t.tenant.id } });
    }
    await prisma.$disconnect();
  });

  const slug = A.tenant.slug;
  const slugB = B.tenant.slug;
  const qr = A.table.qrToken;
  const qrB = B.table.qrToken;
  const admin = A.admin;
  const store = async (s = slug) => (await call<any>('GET', `/public/store/${s}`)).body;
  const tableMenu = async (token = qr) => (await call<any>('GET', `/public/tables/${token}/menu`)).body;
  const inStore = async (productId: string, s = slug) => store(s).then(data => data.categories.flatMap((c: any) => c.products).some((p: any) => p.id === productId));
  const inTableMenu = async (productId: string, token = qr) => tableMenu(token).then(data => data.categories.flatMap((c: any) => c.products).some((p: any) => p.id === productId));
  const create = (body: Record<string, unknown>, token = admin) => call<any>('POST', '/products', token, { price: 10, ...body });
  const patch = (id: string, body: Record<string, unknown>, token = admin) => call<any>('PATCH', `/products/${id}`, token, body);

  await t.test('marcado para a loja aparece; desmarcado some; republicado volta; atualização mantém', async () => {
    const a = await create({ name: 'Publicado A', availableVirtualStore: true, stockControlled: true, initialStock: 50 });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    const b = await create({ name: 'Escondido B', availableVirtualStore: false, stockControlled: true, initialStock: 50 });
    assert.equal(b.status, 201, JSON.stringify(b.body));

    assert.equal(await inStore(a.body.id), true, 'produto marcado nesta store');
    assert.equal(await inStore(b.body.id), false, 'produto desmarcado fora');

    // Atualização genérica (nome/preço) não muda a publicação.
    assert.equal((await patch(a.body.id, { name: 'Publicado A2', price: 12 })).status, 200);
    assert.equal((await patch(b.body.id, { name: 'Escondido B2' })).status, 200);
    assert.equal(await inStore(a.body.id), true, 'continua na store após atualização');
    assert.equal(await inStore(b.body.id), false, 'continua fora após atualização');

    // Despublicar agora.
    assert.equal((await patch(a.body.id, { availableVirtualStore: false })).status, 200);
    assert.equal(await inStore(a.body.id), false, 'retirado da store');

    // Republicar.
    assert.equal((await patch(a.body.id, { availableVirtualStore: true })).status, 200);
    assert.equal(await inStore(a.body.id), true, 'de volta à store');
  });

  await t.test('regras de negócio: localOnly e isComponent são aceitos e o filtro público os oculta da loja', async () => {
    const onlyLocal = await create({ name: 'Só no balcão', availableVirtualStore: true, localOnly: true });
    assert.equal(onlyLocal.status, 201, JSON.stringify(onlyLocal.body));
    const component = await create({ name: 'Componente', availableVirtualStore: true, isComponent: true });
    assert.equal(component.status, 201);
    assert.equal(await inStore(onlyLocal.body.id), false, 'localOnly nunca na loja');
    assert.equal(await inStore(component.body.id), false, 'isComponent nunca na loja');
    // Desligar localOnly reexibe o produto (mesmo produto, mesmo cadastro, preço e estoque intactos).
    assert.equal((await patch(onlyLocal.body.id, { localOnly: false })).status, 200);
    assert.equal(await inStore(onlyLocal.body.id), true, 'voltou à loja após remover localOnly');
  });

  await t.test('produto inativo não aparece; reativar volta', async () => {
    const p = await create({ name: 'Ativo/Inativo', availableVirtualStore: true, availableDigitalMenu: true });
    assert.equal(p.status, 201);
    assert.equal(await inStore(p.body.id), true);
    assert.equal(await inTableMenu(p.body.id), true);
    assert.equal((await patch(p.body.id, { active: false })).status, 200);
    assert.equal(await inStore(p.body.id), false, 'inativo fora da loja');
    assert.equal(await inTableMenu(p.body.id), false, 'inativo fora do cardápio digital');
    assert.equal((await patch(p.body.id, { active: true })).status, 200);
    assert.equal(await inStore(p.body.id), true, 'reativado volta');
    assert.equal(await inTableMenu(p.body.id), true, 'reativado volta ao cardápio digital');
  });

  await t.test('mesmo produto publicado aparece na loja e no cardápio digital; canais independentes', async () => {
    const p = await create({ name: 'Nos dois canais', availableVirtualStore: true, availableDigitalMenu: true });
    assert.equal(p.status, 201);
    assert.equal(await inStore(p.body.id), true, 'loja');
    assert.equal(await inTableMenu(p.body.id), true, 'cardápio digital');

    // Desligar apenas a loja: some da loja, continua no cardápio digital.
    assert.equal((await patch(p.body.id, { availableVirtualStore: false })).status, 200);
    assert.equal(await inStore(p.body.id), false, 'loja sem o produto');
    assert.equal(await inTableMenu(p.body.id), true, 'cardápio mantém o produto');

    // Desligar o cardápio: some dos dois.
    assert.equal((await patch(p.body.id, { availableDigitalMenu: false })).status, 200);
    assert.equal(await inStore(p.body.id), false);
    assert.equal(await inTableMenu(p.body.id), false, 'cardápio sem o produto');

    // Republicar ambos.
    assert.equal((await patch(p.body.id, { availableVirtualStore: true, availableDigitalMenu: true })).status, 200);
    assert.equal(await inStore(p.body.id), true);
    assert.equal(await inTableMenu(p.body.id), true);
  });

  await t.test('editar preço e trocar imagem reflete nos canais; dados fiéis ao cadastro', async () => {
    const p = await create({ name: 'Preço e imagem', price: 15, availableVirtualStore: true, availableDigitalMenu: true });
    assert.equal(p.status, 201);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 3)]);
    const dataUrl = `data:image/png;base64,${png.toString('base64')}`;
    assert.equal((await call<any>('PUT', `/products/${p.body.id}/image`, admin, { dataUrl })).status, 200);

    assert.equal((await patch(p.body.id, { price: 22.9 })).status, 200);
    const storeView = store().then(data => data.categories.flatMap((c: any) => c.products).find((x: any) => x.id === p.body.id));
    const tableView = tableMenu().then(data => data.categories.flatMap((c: any) => c.products).find((x: any) => x.id === p.body.id));
    assert.equal(Number((await storeView).price), 22.9, 'loja mostra o novo preço');
    assert.equal(Number((await tableView).price), 22.9, 'cardápio mostra o novo preço');
    assert.ok((await storeView).imageVersion, 'loja mostra a imagem');
    assert.ok((await tableView).imageVersion, 'cardápio mostra a imagem');

    const served = await fetch(`${base}/public/store/${slug}/products/${p.body.id}/image`);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'image/png');
  });

  await t.test('produtos com adicionais mantêm suas configurações nos canais', async () => {
    const group = await prisma.modifierGroup.create({
      data: { tenantId: A.tenant.id, name: 'Borda', minSelect: 0, maxSelect: 1, active: true, options: { create: [{ name: 'Catupiry', price: 4 }] } },
    });
    const p = await create({ name: 'Pizza com adicionais', price: 30, availableVirtualStore: true, availableDigitalMenu: true });
    assert.equal(p.status, 201);
    await prisma.productModifierGroup.create({ data: { productId: p.body.id, groupId: group.id } });
    const storeView = store().then(data => data.categories.flatMap((c: any) => c.products).find((x: any) => x.id === p.body.id));
    const view = await storeView;
    assert.ok(view, 'produto aparece');
    assert.ok(view.modifierGroups.some((g: any) => g.name === 'Borda' && g.options.some((o: any) => o.name === 'Catupiry' && Number(o.price) === 4)), 'adicionais íntegros na loja');
  });

  await t.test('isolamento entre estabelecimentos: produto de A nunca aparece na loja/QR de B', async () => {
    const p = await create({ name: 'Só do A', availableVirtualStore: true, availableDigitalMenu: true });
    assert.equal(p.status, 201);
    assert.equal(await inStore(p.body.id, slug), true, 'aparece no A');
    assert.equal(await inStore(p.body.id, slugB), false, 'nunca na loja do B');
    assert.equal(await inTableMenu(p.body.id, qr), true, 'aparece no QR do A');
    assert.equal(await inTableMenu(p.body.id, qrB), false, 'nunca no QR do B');
  });
});