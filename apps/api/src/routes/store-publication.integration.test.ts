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
  const tenant = await prisma.tenant.create({ data: { name: `Loja ${tag}`, slug: `loja-${tag}`, status: 'ACTIVE' } });
  const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
  const adminUser = await prisma.user.create({ data: { tenantId: tenant.id, unitId: unit.id, name: 'Admin', email: `admin-loja-${tag}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const admin = signAccessToken({ userId: adminUser.id, tenantId: tenant.id, unitId: unit.id, role: UserRole.ADMIN });
  await saveSettingsSection(prisma, tenant.id, 'fulfillment', { allowDelivery: true, allowPickup: true, allowDineIn: true, deliveryFeeMode: 'SINGLE', singleFee: 5 });
  await saveSettingsSection(prisma, tenant.id, 'hours', { mode: 'OPEN', timezone: 'America/Sao_Paulo', weekly: [] });
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.stockMovement.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.product.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.user.deleteMany({ where: { id: adminUser.id } });
    await prisma.unit.deleteMany({ where: { id: unit.id } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.$disconnect();
  });

  const slug = tenant.slug;
  const store = async () => (await call<any>('GET', `/public/store/${slug}`)).body;
  const inStore = async (productId: string) => store().then(data => data.categories.flatMap((c: any) => c.products).some((p: any) => p.id === productId));
  const create = (body: Record<string, unknown>) => call<any>('POST', '/products', admin, { price: 10, ...body });
  const patch = (id: string, body: Record<string, unknown>) => call<any>('PATCH', `/products/${id}`, admin, body);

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

  await t.test('regras de negócio: localOnly e isComponent não podem ser combinados com canais online (rejeitados com mensagem clara)', async () => {
    const onlyLocal = await create({ name: 'Só no balcão', availableVirtualStore: true, localOnly: true });
    assert.equal(onlyLocal.status, 400, 'localOnly + loja virtual é rejeitado');
    assert.match(onlyLocal.body.message ?? '', /somente atendimento local/i);
    const onlyLocalWa = await create({ name: 'Só no balcão WA', availableWhatsappAi: true, localOnly: true });
    assert.equal(onlyLocalWa.status, 400, 'localOnly + robô é rejeitado');
    const component = await create({ name: 'Componente', availableVirtualStore: true, isComponent: true });
    assert.equal(component.status, 400, 'isComponent + loja virtual é rejeitado');
    // Sem canais online, ambos são aceitos e permanecem fora do catálogo público.
    const localOk = await create({ name: 'Só no balcão OK', localOnly: true, availableVirtualStore: false, availableWhatsappAi: false });
    assert.equal(localOk.status, 201, JSON.stringify(localOk.body));
    assert.equal(await inStore(localOk.body.id), false, 'localOnly nunca na loja');
    const compOk = await create({ name: 'Componente OK', isComponent: true, availableVirtualStore: false, availableWhatsappAi: false, availableDigitalMenu: false });
    assert.equal(compOk.status, 201);
    assert.equal(await inStore(compOk.body.id), false, 'isComponent nunca na loja');
    // PATCH contraditório também é rejeitado.
    assert.equal((await patch(localOk.body.id, { availableVirtualStore: true })).status, 400, 'religar loja em um localOnly é rejeitado');
    assert.equal(await inStore(localOk.body.id), false, 'continua fora');
  });

  await t.test('produto inativo não aparece; reativar volta', async () => {
    const p = await create({ name: 'Ativo/Inativo', availableVirtualStore: true });
    assert.equal(p.status, 201);
    assert.equal(await inStore(p.body.id), true);
    assert.equal((await patch(p.body.id, { active: false })).status, 200);
    assert.equal(await inStore(p.body.id), false, 'inativo fora da loja');
    assert.equal((await patch(p.body.id, { active: true })).status, 200);
    assert.equal(await inStore(p.body.id), true, 'reativado volta');
  });
});