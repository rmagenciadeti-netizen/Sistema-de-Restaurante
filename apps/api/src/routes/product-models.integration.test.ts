import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';

// Product models (pastel and açaí): one operation saves the product with its sizes, flavors/bases, complements, recipe, stock links and margin, and the same
// data is what the PDV, QR menu, virtual store, KDS, stock and price-formation modules read. Needs a migrated PostgreSQL database (RUN_DB_TESTS=1).
test('product models: pastel and açaí work end to end (registration, menus, orders, kitchen, stock, pricing, edition, isolation)', { skip: process.env.RUN_DB_TESTS !== '1', timeout: 240_000 }, async t => {
  process.env.JWT_SECRET = 'b'.repeat(32);
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  async function call<T = any>(method: string, path: string, token?: string, body?: unknown) {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: (response.status === 204 ? null : await response.json().catch(() => null)) as T };
  }
  const suffix = randomBytes(6).toString('hex');
  const tenants: string[] = [];
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    // Restrictive foreign keys (items -> products, movements/recipes -> ingredients) need the history removed first.
    await prisma.order.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.recipeIngredient.deleteMany({ where: { recipe: { tenantId: { in: tenants } } } });
    await prisma.stockMovement.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.$disconnect();
  });

  async function setup(label: string) {
    const tenant = await prisma.tenant.create({ data: { name: `Modelos ${label}`, slug: `modelos-${label}-${suffix}`, status: 'ACTIVE' } });
    tenants.push(tenant.id);
    const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
    const tokens: Record<string, string> = {};
    for (const role of [UserRole.ADMIN, UserRole.WAITER, UserRole.KITCHEN]) {
      const user = await prisma.user.create({ data: { tenantId: tenant.id, unitId: unit.id, name: role, email: `${role}-${label}-${suffix}@test.local`, passwordHash: 'x', role } });
      tokens[role] = signAccessToken({ userId: user.id, tenantId: tenant.id, unitId: unit.id, role });
    }
    const qrToken = randomBytes(24).toString('hex');
    await prisma.restaurantTable.create({ data: { tenantId: tenant.id, unitId: unit.id, label: 'M1', qrToken } });
    const ingredient = (name: string, unitOfMeasure: string, currentStock: number, averageCost: number) => prisma.ingredient.create({ data: { tenantId: tenant.id, name, unitOfMeasure, currentStock, averageCost } });
    return { tenant, unit, admin: tokens.ADMIN, waiter: tokens.WAITER, kitchen: tokens.KITCHEN, qrToken, ingredient };
  }
  const A = await setup('a');
  const B = await setup('b');
  const admin = A.admin;
  const compare = (a: string, b: string) => a.localeCompare(b, 'pt-BR');
  const byName = (a: unknown[], b: unknown[]) => compare(String(a[0]), String(b[0]));

  // ---- fixtures of restaurant A: sectors with printers, a category and ingredients ----
  const sector = async (name: string, address: string) => {
    const created = await call('POST', '/production/sectors', admin, { name, autoPrint: true, unitId: A.unit.id });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal((await call('POST', '/printing/printers', admin, { name: `Impressora ${name}`, connectionType: 'NETWORK', address, sectorId: created.body.id, isPrimary: true, unitId: A.unit.id })).status, 201);
    return created.body as { id: string };
  };
  const pastelaria = await sector('Pastelaria', '192.168.0.71'); const acaiteria = await sector('Açaiteria', '192.168.0.72'); const bar = await sector('Bar', '192.168.0.73');
  const category = (await call('POST', '/products/categories', admin, { name: 'Pastéis e açaís' })).body as { id: string };
  const massa = await A.ingredient('Massa de pastel', 'un', 100, 0.5); const carne = await A.ingredient('Carne moída', 'kg', 10, 40);
  const queijo = await A.ingredient('Queijo mussarela', 'kg', 10, 30); const catupiry = await A.ingredient('Catupiry', 'kg', 5, 28);
  const polpa = await A.ingredient('Polpa de açaí', 'kg', 20, 18); const granola = await A.ingredient('Granola', 'kg', 5, 12);
  const banana = await A.ingredient('Banana', 'kg', 5, 6); const copo = await A.ingredient('Copo e colher', 'un', 100, 0.8);
  const foreignIngredient = await B.ingredient('Carne do B', 'kg', 5, 10);
  const stock = async (id: string) => (await prisma.ingredient.findUniqueOrThrow({ where: { id } })).currentStock.toString();
  const productStock = async (id: string) => (await prisma.product.findUniqueOrThrow({ where: { id } })).stockQuantity.toString();

  // A product made the usual way (pizza template: groups attached to a plain product) must stay exactly as it is through everything below.
  const legacy = (await call('POST', '/products', admin, { name: 'Pizza de modelo antigo', price: 40, categoryId: category.id })).body as { id: string };
  const legacyGroup = (await call('POST', '/catalog/modifier-groups', admin, { name: 'Tamanho da pizza antiga', minSelect: 1, maxSelect: 1, options: [{ name: 'Média', price: 0 }, { name: 'Grande', price: 8 }] })).body as { id: string; options: { id: string; name: string; price: string }[] };
  assert.equal((await call('PUT', `/catalog/products/${legacy.id}/modifier-groups`, admin, { groupIds: [legacyGroup.id] })).status, 200);
  const legacySnapshot = async () => JSON.stringify([await prisma.product.findUniqueOrThrow({ where: { id: legacy.id } }), await prisma.modifierGroup.findUniqueOrThrow({ where: { id: legacyGroup.id }, include: { options: { orderBy: { name: 'asc' } } } }), await prisma.productModifierGroup.findMany({ where: { productId: legacy.id } })]);
  const legacyBefore = await legacySnapshot();

  const pastelBody = (overrides: Record<string, unknown> = {}) => ({
    product: { name: 'Pastel Teste', description: 'Pastel dourado e crocante', categoryId: category.id, sectorId: pastelaria.id, cost: 4.5, prepTimeMinutes: 8, stockControlled: true, stockMin: 2, initialStock: 10 },
    model: {
      config: { type: 'Forno' },
      sizes: [{ name: 'Pequeno', price: 10 }, { name: 'Médio', price: 14, ingredientId: carne.id, ingredientQuantity: 0.03 }, { name: 'Grande', price: 18, ingredientId: carne.id, ingredientQuantity: 0.06 }],
      groups: {
        flavor: { options: [{ name: 'Carne', ingredientId: carne.id, ingredientQuantity: 0.05 }, { name: 'Queijo', ingredientId: queijo.id, ingredientQuantity: 0.04 }, { name: 'Frango com catupiry', price: 2, ingredientId: catupiry.id, ingredientQuantity: 0.03 }] },
        filling: { options: [{ name: 'Catupiry extra', price: 3, ingredientId: catupiry.id, ingredientQuantity: 0.02 }] },
        extra: { maxSelect: 2, options: [{ name: 'Bacon', price: 3 }, { name: 'Molho especial', price: 1.5, sectorId: bar.id }] },
      },
      recipe: { yield: 1, notes: 'Massa e óleo', ingredients: [{ ingredientId: massa.id, quantity: 1 }] },
      pricing: { marginPercent: 80 },
    },
    ...overrides,
  });
  const acaiBody = () => ({
    product: { name: 'Açaí Teste', description: 'Tigela de açaí com frutas', categoryId: category.id, sectorId: acaiteria.id, cost: 6, prepTimeMinutes: 5 },
    model: {
      sizes: [{ ml: 300, price: 15, ingredientId: polpa.id, ingredientQuantity: 0.3 }, { ml: 400, price: 18, ingredientId: polpa.id, ingredientQuantity: 0.4 }, { ml: 500, price: 21, ingredientId: polpa.id, ingredientQuantity: 0.5 }, { ml: 700, price: 27, ingredientId: polpa.id, ingredientQuantity: 0.7 }],
      groups: {
        base: { options: [{ name: 'Açaí tradicional' }, { name: 'Açaí zero', price: 2 }] },
        complement: { options: [{ name: 'Granola', price: 2, ingredientId: granola.id, ingredientQuantity: 0.02 }, { name: 'Leite em pó', price: 2 }] },
        fruit: { maxSelect: 2, options: [{ name: 'Banana', price: 1.5, ingredientId: banana.id, ingredientQuantity: 0.05 }, { name: 'Morango', price: 3 }] },
        topping: { options: [{ name: 'Leite condensado', price: 2, sectorId: bar.id }] },
        cream: { options: [{ name: 'Creme de ninho', price: 4 }] },
        extra: { options: [{ name: 'Paçoca', price: 2.5 }] },
      },
      recipe: { yield: 1, ingredients: [{ ingredientId: copo.id, quantity: 1 }] },
      pricing: { marginPercent: 100 },
    },
  });

  await t.test('only pastel and açaí have model endpoints; invalid payloads answer in Portuguese and save nothing', async () => {
    assert.equal((await call('POST', '/products/models/pizza', admin, pastelBody())).status, 404);
    assert.equal((await call('POST', '/products/models/pastel', undefined, pastelBody())).status, 401);
    assert.equal((await call('POST', '/products/models/pastel', A.waiter, pastelBody())).status, 403, 'only management creates products');
    const before = await prisma.product.count({ where: { tenantId: A.tenant.id } });
    const invalid = async (label: string, mutate: (body: any) => void, expected: RegExp | number = /./, key = 'pastel') => {
      const body: any = key === 'pastel' ? pastelBody() : acaiBody(); mutate(body);
      const response = await call('POST', `/products/models/${key}`, admin, body);
      assert.ok(typeof expected === 'number' ? response.status === expected : response.status === 400 && expected.test(response.body.message), `${label}: ${response.status} ${JSON.stringify(response.body?.message)}`);
    };
    await invalid('no sizes', body => { body.model.sizes = []; }, /ao menos um tamanho/);
    await invalid('negative price', body => { body.model.sizes[0].price = -1; }, /não pode ser negativo/);
    await invalid('three decimals', body => { body.model.sizes[0].price = 10.001; }, /duas casas decimais/);
    await invalid('duplicate size', body => { body.model.sizes[1].name = 'pequeno'; }, /tamanhos repetidos/);
    await invalid('no flavor', body => { delete body.model.groups.flavor; }, /ao menos um sabor/);
    await invalid('duplicate flavor', body => { body.model.groups.flavor.options[1].name = ' carne '; }, /mesmo nome/);
    await invalid('min above max', body => { body.model.groups.extra.minSelect = 3; }, /mínimo de escolhas/);
    await invalid('stock link without quantity', body => { delete body.model.groups.flavor.options[0].ingredientQuantity; }, /ingrediente e a quantidade/);
    await invalid('ingredient of another restaurant', body => { body.model.groups.flavor.options[0].ingredientId = foreignIngredient.id; }, /ingredientes/);
    await invalid('recipe with an ingredient of another restaurant', body => { body.model.recipe.ingredients[0].ingredientId = foreignIngredient.id; }, /ingredientes/);
    await invalid('sector of another restaurant', body => { body.model.groups.extra.options[1].sectorId = (B as any).unit.id; }, /setores/);
    await invalid('unknown group', body => { body.model.groups.fruit = { options: [{ name: 'Banana' }] }; }, /não existe neste modelo/);
    await invalid('initial stock without stock control', body => { body.product.stockControlled = false; }, /controle de saldo/);
    await invalid('too short name', body => { body.product.name = 'P'; }, /ao menos 2 letras/);
    await invalid('açaí without ml', body => { delete body.model.sizes[0].ml; }, /tamanho em ml/, 'acai');
    await invalid('açaí without base', body => { delete body.model.groups.base; }, /base de açaí/, 'acai');
    await invalid('category of another restaurant', body => { body.product.categoryId = '00000000-0000-4000-8000-000000000000'; }, /categoria/);
    assert.equal(await prisma.product.count({ where: { tenantId: A.tenant.id } }), before, 'a refused registration leaves nothing behind');
  });

  await t.test('a failure at the very last step rolls the whole registration back (one atomic operation)', async t2 => {
    const real = prisma.$transaction.bind(prisma) as (operation: (tx: any) => Promise<unknown>, options?: unknown) => Promise<unknown>;
    const failing = (tx: any) => new Proxy(tx, { get: (target, property) => (property === 'recipeIngredient' ? { deleteMany: target.recipeIngredient.deleteMany.bind(target.recipeIngredient), createMany: async () => { throw new Error('boom'); } } : target[property]) });
    const counts = async () => [await prisma.product.count({ where: { tenantId: A.tenant.id } }), await prisma.modifierGroup.count({ where: { tenantId: A.tenant.id } }), await prisma.recipe.count({ where: { tenantId: A.tenant.id } }), await prisma.auditLog.count({ where: { tenantId: A.tenant.id } }), await prisma.productStockMovement.count({ where: { tenantId: A.tenant.id } })];
    const before = await counts();
    t2.mock.method(prisma, '$transaction', (operation: (tx: any) => Promise<unknown>, options?: unknown) => real(tx => operation(failing(tx)), options));
    const body = pastelBody(); body.product.name = 'Pastel Atômico';
    assert.equal((await call('POST', '/products/models/pastel', admin, body)).status, 500);
    t2.mock.restoreAll();
    assert.deepEqual(await counts(), before, 'product, groups, options, recipe, audit and opening balance were all rolled back');
    assert.equal(await prisma.product.count({ where: { tenantId: A.tenant.id, name: 'Pastel Atômico' } }), 0);
  });

  let pastel: any; let acai: any;
  await t.test('pastel: one operation creates the product, its groups and options, recipe, stock and margin', async () => {
    const created = await call('POST', '/products/models/pastel', admin, pastelBody());
    assert.equal(created.status, 201, JSON.stringify(created.body));
    pastel = created.body;
    assert.equal(pastel.key, 'pastel');
    assert.equal(pastel.product.modelKey, 'pastel');
    assert.equal(Number(pastel.product.price), 10, 'the product is sold "a partir de" its cheapest size');
    assert.equal(pastel.product.categoryId, category.id); assert.equal(pastel.product.sectorId, pastelaria.id); assert.equal(Number(pastel.product.stockQuantity), 10);
    assert.equal(pastel.config.type, 'Forno');
    assert.deepEqual(pastel.sizes.map((size: any) => [size.name, Number(size.price)]), [['Pequeno', 10], ['Médio', 14], ['Grande', 18]], 'sizes come back with their FINAL price');
    assert.deepEqual(Object.keys(pastel.groups).sort(), ['extra', 'filling', 'flavor']);
    assert.deepEqual([pastel.groups.flavor.minSelect, pastel.groups.flavor.maxSelect, pastel.groups.filling.maxSelect, pastel.groups.extra.minSelect, pastel.groups.extra.maxSelect], [1, 1, 3, 0, 2]);
    assert.equal(pastel.groups.flavor.name, 'Sabores — Pastel Teste');
    assert.equal(pastel.recipe.ingredients.length, 1); assert.equal(pastel.pricing.marginPercent, 80);

    const stored = await prisma.product.findUniqueOrThrow({ where: { id: pastel.product.id }, include: { modifierGroups: { include: { group: { include: { options: true } } } }, recipe: { include: { ingredients: true } }, pricing: true } });
    assert.equal(stored.modelKey, 'pastel');
    assert.equal(stored.modifierGroups.length, 4, 'size, flavor, filling and extra are linked to the product');
    const sizeGroup = stored.modifierGroups.map(link => link.group).find(group => group.name === 'Tamanho — Pastel Teste')!;
    assert.deepEqual([sizeGroup.minSelect, sizeGroup.maxSelect, sizeGroup.active], [1, 1, true]);
    assert.deepEqual(sizeGroup.options.map(option => [option.name, Number(option.price)]).sort(), [['Grande', 8], ['Médio', 4], ['Pequeno', 0]], 'option price = difference to the cheapest size');
    assert.equal((stored.modelConfig as any).groups.size, sizeGroup.id);
    assert.equal(stored.recipe?.ingredients.length, 1); assert.equal(Number(stored.pricing?.marginPercent), 80);
    assert.equal(await prisma.productStockMovement.count({ where: { productId: stored.id, type: 'ADJUSTMENT' } }), 1, 'opening balance is a movement');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { tenantId: A.tenant.id, entityId: stored.id, action: 'PRODUCT_CREATED' } });
    assert.equal((audit.metadata as any).modelKey, 'pastel');
    assert.equal(await prisma.priceHistory.count({ where: { productId: stored.id, reason: 'PRODUCT_CREATED' } }), 1);

    const reopened = await call('GET', `/products/${pastel.product.id}/model`, admin);
    assert.equal(reopened.status, 200);
    assert.deepEqual({ ...reopened.body, product: undefined }, { ...pastel, product: undefined }, 'editing reopens the form fully populated from the database');
    const listed = (await call('GET', '/products?pageSize=100', admin)).body.items.find((item: any) => item.id === pastel.product.id);
    assert.equal(listed.modelKey, 'pastel'); assert.equal(listed.modelConfig.type, 'Forno');
  });

  await t.test('açaí: sizes in ml (300, 400, 500, 700), base, complements, fruits, toppings, creams and extras with individual prices', async () => {
    const created = await call('POST', '/products/models/acai', admin, acaiBody());
    assert.equal(created.status, 201, JSON.stringify(created.body));
    acai = created.body;
    assert.equal(Number(acai.product.price), 15);
    assert.deepEqual(acai.sizes.map((size: any) => [size.name, size.ml, Number(size.price)]), [['300 ml', 300, 15], ['400 ml', 400, 18], ['500 ml', 500, 21], ['700 ml', 700, 27]]);
    assert.deepEqual(Object.keys(acai.groups).sort(), ['base', 'complement', 'cream', 'extra', 'fruit', 'topping']);
    assert.deepEqual(acai.groups.base.options.map((option: any) => [option.name, Number(option.price)]), [['Açaí tradicional', 0], ['Açaí zero', 2]]);
    assert.equal(acai.groups.topping.options[0].sectorId, bar.id);
    assert.equal(acai.groups.fruit.options.find((option: any) => option.name === 'Banana').ingredientId, banana.id);
    assert.equal(Number((await prisma.productPricing.findUniqueOrThrow({ where: { productId: acai.product.id } })).marginPercent), 100);
    assert.equal(acai.product.stockControlled, false);
  });

  const ids = (state: any) => ({ size: state.groups && state.sizes.map((size: any) => size.id).sort(), groups: Object.fromEntries(Object.entries(state.groups).map(([role, group]: any) => [role, [group.id, group.options.map((option: any) => option.id).sort()]])) });
  const menuProduct = (menu: any, id: string) => menu.categories.flatMap((entry: any) => entry.products).find((product: any) => product.id === id);
  const group = (product: any, name: string) => product.modifierGroups.find((item: any) => item.name === name);
  const optionId = (state: any, role: string, name: string) => (role === 'size' ? state.sizes : state.groups[role].options).find((option: any) => option.name === name).id;

  await t.test('the QR menu and the virtual store expose both models with their groups and option prices', async () => {
    const qr = await call('GET', `/public/tables/${A.qrToken}/menu`);
    const store = await call('GET', `/public/store/${A.tenant.slug}`);
    for (const menu of [qr.body, store.body]) {
      const pastelMenu = menuProduct(menu, pastel.product.id);
      assert.equal(Number(pastelMenu.price), 10);
      assert.deepEqual([pastelMenu.modifierGroups.length, group(pastelMenu, 'Tamanho — Pastel Teste').minSelect, group(pastelMenu, 'Tamanho — Pastel Teste').maxSelect], [4, 1, 1]);
      assert.deepEqual(group(pastelMenu, 'Tamanho — Pastel Teste').options.map((option: any) => [option.name, Number(option.price)]).sort(), [['Grande', 8], ['Médio', 4], ['Pequeno', 0]]);
      assert.deepEqual(group(pastelMenu, 'Sabores — Pastel Teste').options.map((option: any) => [option.name, Number(option.price)]).sort(), [['Carne', 0], ['Frango com catupiry', 2], ['Queijo', 0]]);
      assert.equal(group(pastelMenu, 'Adicionais — Pastel Teste').maxSelect, 2);
      const acaiMenu = menuProduct(menu, acai.product.id);
      assert.equal(acaiMenu.modifierGroups.length, 7);
      assert.deepEqual(group(acaiMenu, 'Tamanho — Açaí Teste').options.map((option: any) => [option.name, Number(option.price)]).sort(), [['300 ml', 0], ['400 ml', 3], ['500 ml', 6], ['700 ml', 12]]);
      assert.deepEqual(group(acaiMenu, 'Frutas — Açaí Teste').options.map((option: any) => option.name).sort(), ['Banana', 'Morango']);
      assert.ok(!JSON.stringify(menu).includes('ingredient'), 'stock links are not public');
    }
    const legacyMenu = menuProduct(store.body, legacy.id);
    assert.equal(legacyMenu.modifierGroups.length, 1);
  });

  const posItem = (productId: string, quantity: number, modifiers: string[]) => ({ productId, quantity, modifiers: modifiers.map(id => ({ optionId: id })) });
  let pastelOrder: any;
  await t.test('POS: required groups are enforced, totals add the option prices and items reach their production sectors', async () => {
    const m = (role: string, name: string) => optionId(pastel, role, name);
    const order = (items: unknown[]) => call('POST', '/orders', admin, { channel: 'POS', items });
    assert.equal((await order([posItem(pastel.product.id, 1, [])])).status, 400, 'size and flavor are required');
    assert.equal((await order([posItem(pastel.product.id, 1, [m('size', 'Médio')])])).status, 400, 'flavor is required');
    assert.equal((await order([posItem(pastel.product.id, 1, [m('flavor', 'Carne')])])).status, 400, 'size is required');
    assert.equal((await order([posItem(pastel.product.id, 1, [m('size', 'Médio'), m('size', 'Grande'), m('flavor', 'Carne')])])).status, 400, 'a single size');
    assert.equal((await order([posItem(pastel.product.id, 1, [m('size', 'Médio'), m('flavor', 'Carne'), m('flavor', 'Queijo')])])).status, 400, 'a single flavor');
    assert.equal((await order([posItem(pastel.product.id, 1, [m('size', 'Médio'), m('flavor', 'Carne'), m('extra', 'Bacon'), m('extra', 'Molho especial'), m('extra', 'Bacon')])])).status, 400, 'at most two extras');
    assert.equal(await productStock(pastel.product.id), '10', 'refused orders do not touch the stock');

    const created = await order([posItem(pastel.product.id, 2, [m('size', 'Médio'), m('flavor', 'Frango com catupiry'), m('extra', 'Bacon'), m('extra', 'Molho especial')])]);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    pastelOrder = created.body;
    assert.equal(Number(pastelOrder.total), (10 + 4 + 2 + 3 + 1.5) * 2);
    assert.equal(pastelOrder.items[0].sectorId, pastelaria.id);
    assert.deepEqual(pastelOrder.items[0].modifiers.map((modifier: any) => [modifier.name, Number(modifier.price)]).sort(byName), [['Bacon', 3], ['Frango com catupiry', 2], ['Médio', 4], ['Molho especial', 1.5]], 'option names and prices are snapshotted on the order');
    assert.equal(pastelOrder.items[0].modifiers.find((modifier: any) => modifier.name === 'Molho especial').sectorId, bar.id);

    const jobs = await prisma.printJob.findMany({ where: { orderId: pastelOrder.id } });
    assert.deepEqual(jobs.map(job => job.sectorId).sort(), [bar.id, pastelaria.id].sort(), 'the product sector and the sector of an option each get their ticket');
    assert.match(jobs.find(job => job.sectorId === pastelaria.id)!.content, /2x Pastel Teste/);
    assert.match(jobs.find(job => job.sectorId === pastelaria.id)!.content, /1x Bacon/);
    assert.doesNotMatch(jobs.find(job => job.sectorId === pastelaria.id)!.content, /Molho especial/);
    assert.match(jobs.find(job => job.sectorId === bar.id)!.content, /para Pastel Teste/);

    const kds = (await call('GET', `/production/kds?sectorId=${pastelaria.id}`, A.kitchen)).body.items.filter((item: any) => item.orderId === pastelOrder.id);
    assert.equal(kds.length, 1); assert.equal(kds[0].product.name, 'Pastel Teste');
    assert.deepEqual(kds[0].modifiers.map((modifier: any) => modifier.name).sort(compare), ['Bacon', 'Frango com catupiry', 'Médio', 'Molho especial']);
  });

  await t.test('stock: the product balance is reserved on creation, ingredients leave when preparation starts (recipe and option links) and cancelling gives everything back', async () => {
    assert.equal(await productStock(pastel.product.id), '8', 'product stock reserved for 2 pastéis');
    const status = (value: string) => call('PATCH', `/orders/${pastelOrder.id}/status`, admin, { status: value });
    assert.equal((await status('PREPARING')).status, 200);
    assert.equal(await stock(massa.id), '98', 'recipe: 1 massa × 2');
    assert.equal(await stock(carne.id), '9.94', 'size Médio links 0.03 kg of meat × 2');
    assert.equal(await stock(catupiry.id), '4.94', 'flavor Frango com catupiry links 0.03 kg × 2');
    assert.equal(await stock(queijo.id), '10');
    assert.equal(await prisma.stockMovement.count({ where: { tenantId: A.tenant.id, reference: pastelOrder.id, type: 'ORDER_CONSUMPTION' } }), 3);
    assert.equal((await status('CANCELLED')).status, 200);
    assert.deepEqual([await stock(massa.id), await stock(carne.id), await stock(catupiry.id), await productStock(pastel.product.id)], ['100', '10', '5', '10'], 'cancellation returns ingredients and product balance');
    assert.equal(await prisma.stockMovement.count({ where: { tenantId: A.tenant.id, reference: pastelOrder.id, type: 'ORDER_REVERSAL' } }), 3);
    const unavailable = await call('POST', '/orders', admin, { channel: 'POS', items: [posItem(pastel.product.id, 11, [optionId(pastel, 'size', 'Pequeno'), optionId(pastel, 'flavor', 'Carne')])] });
    assert.equal(unavailable.status, 409, 'the product balance cannot go below zero');
  });

  await t.test('açaí: POS order with ml size, base, complements and fruits; stock leaves by recipe and option links and returns on cancellation', async () => {
    const m = (role: string, name: string) => optionId(acai, role, name);
    const order = (modifiers: string[]) => call('POST', '/orders', admin, { channel: 'POS', items: [posItem(acai.product.id, 1, modifiers)] });
    assert.equal((await order([m('size', '500 ml')])).status, 400, 'the base is required');
    assert.equal((await order([m('base', 'Açaí zero')])).status, 400, 'the size is required');
    assert.equal((await order([m('size', '500 ml'), m('base', 'Açaí zero'), m('fruit', 'Banana'), m('fruit', 'Morango'), m('fruit', 'Banana')])).status, 400, 'at most two fruits');
    const created = await order([m('size', '500 ml'), m('base', 'Açaí zero'), m('complement', 'Granola'), m('fruit', 'Banana'), m('fruit', 'Morango'), m('topping', 'Leite condensado')]);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(Number(created.body.total), 15 + 6 + 2 + 2 + 1.5 + 3 + 2);
    assert.equal(created.body.items[0].sectorId, acaiteria.id);
    assert.equal((await call('GET', `/production/kds?sectorId=${acaiteria.id}`, A.kitchen)).body.items.filter((item: any) => item.orderId === created.body.id).length, 1);
    assert.equal((await call('PATCH', `/orders/${created.body.id}/status`, admin, { status: 'PREPARING' })).status, 200);
    assert.deepEqual([await stock(polpa.id), await stock(granola.id), await stock(banana.id), await stock(copo.id)], ['19.5', '4.98', '4.95', '99']);
    assert.equal((await call('PATCH', `/orders/${created.body.id}/status`, admin, { status: 'CANCELLED' })).status, 200);
    assert.deepEqual([await stock(polpa.id), await stock(granola.id), await stock(banana.id), await stock(copo.id)], ['20', '5', '5', '100']);
  });

  await t.test('QR table and virtual store (delivery) orders price and snapshot the same options', async () => {
    const m = (role: string, name: string) => optionId(pastel, role, name);
    const table = await call('POST', `/public/tables/${A.qrToken}/orders`, undefined, { items: [posItem(pastel.product.id, 1, [m('size', 'Pequeno'), m('flavor', 'Carne')])] });
    assert.equal(table.status, 201, JSON.stringify(table.body));
    assert.equal(Number(table.body.total), 10);
    assert.equal((await call('POST', `/public/tables/${A.qrToken}/orders`, undefined, { items: [posItem(pastel.product.id, 1, [m('size', 'Pequeno')])] })).status, 400, 'required flavor');
    const delivery = await call('POST', `/public/store/${A.tenant.slug}/orders`, undefined, { fulfillment: 'DELIVERY', customer: { name: 'Cliente Modelo', phone: '11999990000' }, address: 'Rua das Flores, 10', items: [posItem(pastel.product.id, 1, [m('size', 'Grande'), m('flavor', 'Queijo'), m('filling', 'Catupiry extra')]), posItem(acai.product.id, 1, [optionId(acai, 'size', '700 ml'), optionId(acai, 'base', 'Açaí tradicional')])] });
    assert.equal(delivery.status, 201, JSON.stringify(delivery.body));
    assert.equal(Number(delivery.body.total), (10 + 8 + 0 + 3) + (15 + 12 + 0));
    const stored = await prisma.order.findFirstOrThrow({ where: { code: delivery.body.code }, include: { items: { include: { modifiers: true } }, deliveryJob: true } });
    assert.equal(stored.channel, 'DELIVERY'); assert.ok(stored.deliveryJob);
    assert.deepEqual(stored.items.find(item => item.productId === pastel.product.id)!.modifiers.map(modifier => modifier.name).sort(), ['Catupiry extra', 'Grande', 'Queijo']);
    assert.equal(await productStock(pastel.product.id), '8', 'both self-service orders reserved product stock');
  });

  await t.test('comanda (table tab), cash payment, reports and profit treat model sales like any other sale', async () => {
    const m = (role: string, name: string) => optionId(acai, role, name);
    const session = await call('POST', '/cash/sessions', admin, { openingAmount: 100, unitId: A.unit.id });
    assert.equal(session.status, 201, JSON.stringify(session.body));
    const report = async (kind: string) => (await call('GET', `/reports/x/${kind}`, admin)).body;
    const acaiRow = (body: any) => body.rows.find((row: any) => row.product === 'Açaí Teste') ?? { quantity: 0, revenue: 0 };
    const soldBefore = acaiRow(await report('products-sold'));

    const comanda = await call('POST', '/orders', admin, { channel: 'TABLE', tableLabel: 'Comanda 7', applyServiceFee: false, items: [posItem(acai.product.id, 2, [m('size', '400 ml'), m('base', 'Açaí zero'), m('fruit', 'Morango'), m('extra', 'Paçoca')])] });
    assert.equal(comanda.status, 201, JSON.stringify(comanda.body));
    assert.equal(Number(comanda.body.total), (15 + 3 + 2 + 3 + 2.5) * 2, 'price a partir de + 400 ml + base zero + morango + paçoca, twice');
    const tab = (await call('GET', '/orders?scope=active&table=1&pageSize=100', admin)).body.items.find((order: any) => order.id === comanda.body.id);
    assert.ok(tab, 'the order shows on Comandas'); assert.equal(tab.tableLabel, 'Comanda 7');
    assert.deepEqual(tab.items[0].modifiers.map((modifier: any) => modifier.name).sort(compare), ['400 ml', 'Açaí zero', 'Morango', 'Paçoca'].sort(compare), 'the chosen options are on the tab');

    const paid = await call('POST', '/cash/payments', admin, { orderId: comanda.body.id, method: 'CASH', amount: 51, cashSessionId: session.body.id });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    assert.equal((await call('POST', '/cash/payments', admin, { orderId: comanda.body.id, method: 'CASH', amount: 1, cashSessionId: session.body.id })).status, 409, 'the order is already paid in full');
    for (const status of ['PREPARING', 'READY', 'COMPLETED']) assert.equal((await call('PATCH', `/orders/${comanda.body.id}/status`, admin, { status })).status, 200, status);
    assert.deepEqual([await stock(polpa.id), await stock(copo.id)], ['19.2', '98'], '400 ml consumes 0,4 kg of polpa per cup and the recipe one cup and spoon, twice');

    const soldAfter = acaiRow(await report('products-sold'));
    assert.equal(Number(soldAfter.quantity) - Number(soldBefore.quantity), 2); assert.equal(Number(soldAfter.revenue) - Number(soldBefore.revenue), 51);
    const byPayment = (await report('sales-by-payment')).rows.find((row: any) => row.kind === 'Dinheiro');
    assert.ok(byPayment && Number(byPayment.amount) >= 51, 'the cash payment is in the payment report');
    const profit = (await call('GET', '/profit/summary', admin)).body;
    const profitRow = profit.byProduct.find((row: any) => row.name === 'Açaí Teste');
    assert.deepEqual([profitRow.units, profitRow.revenue, profitRow.cost, profitRow.profit], [2, 51, 12, 39], 'revenue includes the options and the production cost of the model is the frozen cost of the sale');
    const availability = (await report('availability')).rows.find((row: any) => row.product === 'Açaí Teste');
    assert.deepEqual([availability.stock, availability.portions, availability.limiting], ['Disponível', 98, 'Copo e colher'], 'availability follows the ficha técnica of the model');
    assert.equal((await call('GET', '/cash/payments', admin)).body.items.some((payment: any) => payment.id === paid.body.payment.id), true);
  });

  await t.test('price formation, profit and reports keep working for model products', async () => {
    const pricing = await call('GET', `/pricing/products/${pastel.product.id}`, admin);
    assert.equal(pricing.status, 200);
    assert.equal(Number(pricing.body.product.cost), 4.5); assert.equal(Number(pricing.body.pricing.marginPercent), 80);
    assert.equal(pricing.body.result.ok, true);
    assert.ok(Number(pricing.body.result.recommendedPrice) >= 8.09, 'recommended price follows cost and the margin saved by the model');
    const recipes = await call('GET', '/profit/recipes', admin);
    const row = recipes.body.items.find((item: any) => item.id === pastel.product.id);
    assert.equal(row.recipeCost, 0.5); assert.equal(row.registeredCost, 4.5);
    const sold = await prisma.orderItem.findFirstOrThrow({ where: { productId: pastel.product.id, order: { id: pastelOrder.id } } });
    assert.equal(Number(sold.unitCost), 4.5, 'the production cost is frozen on the sale for profit reports');
    assert.equal((await call('POST', `/pricing/products/${acai.product.id}/apply-price`, admin, { price: 16, confirm: true })).status, 200);
    assert.equal(Number((await prisma.product.findUniqueOrThrow({ where: { id: acai.product.id } })).price), 16);
    const afterPriceChange = await call('GET', `/products/${acai.product.id}/model`, admin);
    assert.deepEqual(afterPriceChange.body.sizes.map((size: any) => Number(size.price)), [16, 19, 22, 28], 'sizes keep their difference when the base price is changed elsewhere');
    assert.equal((await call('POST', `/pricing/products/${acai.product.id}/apply-price`, admin, { price: 15, confirm: true })).status, 200);
    const description = await call('PATCH', `/products/${pastel.product.id}`, admin, { description: 'Pastel assado' });
    assert.equal(description.status, 200);
    assert.equal(description.body.modelKey, 'pastel', 'the plain product route keeps the model');
  });

  await t.test('editing keeps every id, renames groups with the product, deactivates removed options and reaches the menus', async () => {
    const before = ids(pastel);
    const put = (body: any) => call('PUT', `/products/${pastel.product.id}/model`, admin, body);
    const same = await put({ product: { name: 'Pastel Teste', description: 'Pastel dourado e crocante', categoryId: category.id, sectorId: pastelaria.id, cost: 4.5, prepTimeMinutes: 8, stockControlled: true, stockMin: 2 }, model: pastelBody().model });
    assert.equal(same.status, 200, JSON.stringify(same.body));
    assert.deepEqual(ids(same.body), before, 'saving the same data again changes nothing (idempotent)');
    assert.equal(await prisma.modifierOption.count({ where: { group: { products: { some: { productId: pastel.product.id } } } } }), 3 + 3 + 1 + 2);
    assert.equal(Number(same.body.product.stockQuantity), 8, 'a model edit does not reset the balance');

    const edited = pastelBody().model as any;
    edited.sizes[1].price = 15;
    edited.groups.flavor.options = [edited.groups.flavor.options[0], edited.groups.flavor.options[2], { name: 'Calabresa', price: 1 }];
    edited.groups.extra.options[0].price = 3.5;
    edited.recipe = { yield: 2, notes: 'Receita para 2', ingredients: [{ ingredientId: massa.id, quantity: 2 }, { ingredientId: queijo.id, quantity: 0.01 }] };
    edited.pricing = { marginPercent: null };
    const updated = await put({ product: { name: 'Pastel Teste Plus', price: 999, description: 'Novo texto' }, model: edited });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    const after = ids(updated.body);
    assert.deepEqual(after.size, before.size, 'the size options keep their ids');
    assert.deepEqual(after.groups.filling, before.groups.filling);
    assert.equal(optionId(updated.body, 'flavor', 'Carne'), optionId(pastel, 'flavor', 'Carne'), 'unchanged options keep their id');
    assert.equal(optionId(updated.body, 'size', 'Médio'), optionId(pastel, 'size', 'Médio'));
    assert.deepEqual(updated.body.sizes.map((size: any) => [size.name, Number(size.price)]), [['Pequeno', 10], ['Médio', 15], ['Grande', 18]]);
    assert.equal(Number(updated.body.product.price), 10, 'the price sent by the form is ignored: it comes from the sizes');
    assert.equal(updated.body.product.name, 'Pastel Teste Plus'); assert.equal(updated.body.product.description, 'Novo texto');
    assert.equal(updated.body.groups.flavor.name, 'Sabores — Pastel Teste Plus', 'groups are renamed with the product');
    assert.deepEqual(updated.body.groups.flavor.options.map((option: any) => option.name).sort(), ['Calabresa', 'Carne', 'Frango com catupiry']);
    assert.equal(updated.body.recipe.ingredients.length, 2); assert.equal(updated.body.recipe.yield, '2');
    assert.equal(updated.body.pricing.marginPercent, null, 'a blank margin goes back to the company default');
    const removed = await prisma.modifierOption.findFirstOrThrow({ where: { id: optionId(pastel, 'flavor', 'Queijo') } });
    assert.equal(removed.active, false, 'a removed option is deactivated, never deleted');
    assert.equal((await call('POST', '/orders', admin, { channel: 'POS', items: [posItem(pastel.product.id, 1, [optionId(pastel, 'size', 'Pequeno'), removed.id])] })).status, 400, 'a deactivated option cannot be ordered');
    assert.equal((await prisma.orderItemModifier.count({ where: { orderItem: { orderId: pastelOrder.id } } })), 4, 'old orders keep their snapshots');

    const menu = menuProduct((await call('GET', `/public/store/${A.tenant.slug}`)).body, pastel.product.id);
    assert.equal(menu.name, 'Pastel Teste Plus');
    assert.deepEqual(group(menu, 'Sabores — Pastel Teste Plus').options.map((option: any) => option.name).sort(), ['Calabresa', 'Carne', 'Frango com catupiry']);
    assert.equal(Number(group(menu, 'Tamanho — Pastel Teste Plus').options.find((option: any) => option.name === 'Médio').price), 5);
    // The calabresa flavor can be ordered on the same product through the PDV.
    const calabresa = await call('POST', '/orders', admin, { channel: 'POS', items: [posItem(pastel.product.id, 1, [optionId(updated.body, 'size', 'Médio'), optionId(updated.body, 'flavor', 'Calabresa')])] });
    assert.equal(calabresa.status, 201, JSON.stringify(calabresa.body)); assert.equal(Number(calabresa.body.total), 10 + 5 + 1);
    assert.equal((await call('PATCH', `/orders/${calabresa.body.id}/status`, admin, { status: 'CANCELLED' })).status, 200);
    pastel = updated.body;
    assert.equal(await prisma.auditLog.count({ where: { tenantId: A.tenant.id, entityId: pastel.product.id, action: 'PRODUCT_UPDATED' } }), 3, 'the plain product edit and both model edits are audited');
  });

  await t.test('açaí edition: a custom ml size, an emptied group that comes back on the same row, and groups shared with other products are never mutated', async () => {
    const put = (body: any) => call('PUT', `/products/${acai.product.id}/model`, admin, body);
    const edited = acaiBody().model as any;
    edited.sizes = [edited.sizes[0], edited.sizes[2], { ml: 1000, price: 40, ingredientId: polpa.id, ingredientQuantity: 1 }, { name: 'Copinho', ml: 200, price: 12 }];
    delete edited.groups.cream; edited.groups.base.options[1].price = 2.5;
    const updated = await put({ product: { name: 'Açaí Teste' }, model: edited });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.deepEqual(updated.body.sizes.map((size: any) => [size.name, size.ml, Number(size.price)]), [['Copinho', 200, 12], ['300 ml', 300, 15], ['500 ml', 500, 21], ['1000 ml', 1000, 40]]);
    assert.equal(Number(updated.body.product.price), 12, 'the cheapest size is the new "a partir de" price');
    assert.equal(optionId(updated.body, 'size', '500 ml'), optionId(acai, 'size', '500 ml'));
    assert.equal(updated.body.groups.cream, undefined);
    const creamGroup = await prisma.modifierGroup.findUniqueOrThrow({ where: { id: acai.groups.cream.id }, include: { options: true } });
    assert.equal(creamGroup.active, false, 'a group left empty is deactivated');
    assert.ok(creamGroup.options.every(option => !option.active));
    const hidden = menuProduct((await call('GET', `/public/tables/${A.qrToken}/menu`)).body, acai.product.id);
    assert.equal(hidden.modifierGroups.some((item: any) => item.name.startsWith('Cremes')), false, 'menus hide inactive groups');
    assert.equal((await call('POST', '/orders', admin, { channel: 'POS', items: [posItem(acai.product.id, 1, [optionId(updated.body, 'size', '500 ml'), optionId(acai, 'base', 'Açaí tradicional')])] })).status, 201, 'an emptied optional group no longer blocks the sale');

    const back = await put({ product: {}, model: { ...acaiBody().model, sizes: edited.sizes } });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal(back.body.groups.cream.id, acai.groups.cream.id, 'the group comes back on the same row');
    assert.equal(back.body.groups.cream.options[0].id, acai.groups.cream.options[0].id);

    // A private group linked to another product meanwhile is left alone: the model gets a new one.
    const other = (await call('POST', '/products', admin, { name: 'Outro produto', price: 5 })).body;
    assert.equal((await call('PUT', `/catalog/products/${other.id}/modifier-groups`, admin, { groupIds: [back.body.groups.fruit.id] })).status, 200);
    const fruitOptionsBefore = JSON.stringify((await prisma.modifierGroup.findUniqueOrThrow({ where: { id: back.body.groups.fruit.id }, include: { options: { orderBy: { name: 'asc' } } } })));
    const fruits = acaiBody().model as any; fruits.sizes = edited.sizes; fruits.groups.fruit.options = [{ name: 'Kiwi', price: 4 }];
    const forked = await put({ product: {}, model: fruits });
    assert.equal(forked.status, 200, JSON.stringify(forked.body));
    assert.notEqual(forked.body.groups.fruit.id, back.body.groups.fruit.id, 'a new private group was created');
    assert.deepEqual(forked.body.groups.fruit.options.map((option: any) => option.name), ['Kiwi']);
    assert.equal(JSON.stringify(await prisma.modifierGroup.findUniqueOrThrow({ where: { id: back.body.groups.fruit.id }, include: { options: { orderBy: { name: 'asc' } } } })), fruitOptionsBefore, 'the shared group was not changed');
    assert.equal(await prisma.productModifierGroup.count({ where: { productId: acai.product.id, groupId: back.body.groups.fruit.id } }), 0, 'and it is no longer linked to the model product');
    assert.equal(await prisma.productModifierGroup.count({ where: { productId: other.id, groupId: back.body.groups.fruit.id } }), 1);
    acai = forked.body;
    const catalog = await call('GET', '/catalog/modifier-groups', admin);
    assert.ok(catalog.body.items.some((item: any) => item.id === acai.groups.base.id && item.products.some((link: any) => link.productId === acai.product.id)), 'the model groups are listed in Adicionais e combos');
  });

  await t.test('other restaurants and profiles without permission cannot read or change models; costs stay hidden from operational profiles', async () => {
    const url = `/products/${pastel.product.id}/model`;
    assert.equal((await call('GET', url, B.admin)).status, 404);
    assert.equal((await call('PUT', url, B.admin, { product: {}, model: pastelBody().model })).status, 404);
    assert.equal((await call('PUT', url, A.waiter, { product: {}, model: pastelBody().model })).status, 403);
    assert.equal((await call('GET', url)).status, 401);
    const foreign = pastelBody(); (foreign.product as any).sectorId = pastelaria.id;
    assert.equal((await call('POST', '/products/models/pastel', B.admin, foreign)).status, 400, 'B cannot use the sector, category or ingredients of A');
    const own = await call('POST', '/products/models/pastel', B.admin, { product: { name: 'Pastel do B' }, model: { sizes: [{ name: 'Único', price: 9 }], groups: { flavor: { options: [{ name: 'Carne', ingredientId: foreignIngredient.id, ingredientQuantity: 0.05 }] } } } });
    assert.equal(own.status, 201, JSON.stringify(own.body));
    assert.equal((await call('GET', `/products/${own.body.product.id}/model`, admin)).status, 404, 'A cannot read the model of B');
    assert.equal(menuProduct((await call('GET', `/public/store/${A.tenant.slug}`)).body, own.body.product.id), undefined);
    assert.equal(menuProduct((await call('GET', `/public/store/${B.tenant.slug}`)).body, pastel.product.id), undefined);

    const asAdmin = await call('GET', url, admin);
    assert.ok(asAdmin.body.pricing && asAdmin.body.recipe.ingredients[0].ingredient.averageCost !== undefined && asAdmin.body.product.cost !== undefined);
    for (const token of [A.waiter, A.kitchen]) {
      const view = await call('GET', url, token);
      assert.equal(view.status, 200);
      assert.equal(view.body.sizes.length, 3);
      assert.equal(view.body.pricing, undefined, 'the desired margin is financial information');
      assert.ok(!JSON.stringify(view.body).match(/"(cost|averageCost|unitCost)"/), 'cost fields are stripped for profiles without financial permission');
    }
    assert.equal((await call('GET', `/products/${legacy.id}/model`, admin)).status, 404, 'a product without model has no model data');
    assert.equal((await call('PUT', `/products/${legacy.id}/model`, admin, { product: {}, model: pastelBody().model })).status, 409);
  });

  await t.test('products and templates created the usual way are untouched', async () => {
    assert.equal(await legacySnapshot(), legacyBefore, 'product, groups, options and links are byte-for-byte the same');
    const plain = await call('PATCH', `/products/${legacy.id}`, admin, { description: 'Continua editável' });
    assert.equal(plain.status, 200); assert.equal(plain.body.modelKey, null);
    const order = await call('POST', '/orders', admin, { channel: 'POS', items: [{ productId: legacy.id, quantity: 1, modifiers: [{ optionId: legacyGroup.options.find(option => option.name === 'Grande')!.id }] }] });
    assert.equal(order.status, 201, JSON.stringify(order.body)); assert.equal(Number(order.body.total), 48);
    const list = (await call('GET', '/products?pageSize=100', admin)).body.items;
    assert.equal(list.find((item: any) => item.id === legacy.id).modelKey, null);
    assert.deepEqual(list.filter((item: any) => item.modelKey).map((item: any) => item.modelKey).sort(), ['acai', 'pastel']);
  });

  await t.test('the ficha técnica of a model is the usual one: the stock screen reads and edits it and the model form shows the change', async () => {
    const recipe = await call('GET', `/inventory/recipes/${pastel.product.id}`, admin);
    assert.equal(recipe.status, 200); assert.deepEqual(recipe.body.ingredients.map((line: any) => [line.ingredient.name, Number(line.quantity)]).sort(byName), [['Massa de pastel', 2], ['Queijo mussarela', 0.01]]);
    const saved = await call('PUT', `/inventory/recipes/${pastel.product.id}`, admin, { yield: 4, notes: 'Lote de 4', ingredients: [{ ingredientId: massa.id, quantity: 4 }] });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const reopened = await call('GET', `/products/${pastel.product.id}/model`, admin);
    assert.deepEqual([reopened.body.recipe.yield, reopened.body.recipe.notes, reopened.body.recipe.ingredients.map((line: any) => line.ingredientId)], ['4', 'Lote de 4', [massa.id]]);
    assert.deepEqual(ids(reopened.body), ids(pastel), 'the groups and options were not touched');
    assert.equal(await prisma.recipe.count({ where: { productId: pastel.product.id } }), 1, 'one ficha técnica per product, no parallel structure');
    const cleared = await call('PUT', `/products/${pastel.product.id}/model`, admin, { product: {}, model: { ...pastelBody().model, recipe: null } });
    assert.equal(cleared.status, 200); assert.equal(cleared.body.recipe, null);
    assert.equal((await call('GET', `/inventory/recipes/${pastel.product.id}`, admin)).status, 404, 'removing it in the model form removes the ficha técnica');
  });

  await t.test('two products with the same name get their own readable groups, and a rename carries over to them', async () => {
    const twin = (name: string) => ({ product: { name }, model: { sizes: [{ name: 'Único', price: 9 }], groups: { flavor: { options: [{ name: 'Carne' }] } } } });
    const one = await call('POST', '/products/models/pastel', admin, twin('Pastel Gêmeo')); const two = await call('POST', '/products/models/pastel', admin, twin('Pastel Gêmeo'));
    assert.equal(one.status, 201, JSON.stringify(one.body)); assert.equal(two.status, 201, JSON.stringify(two.body));
    assert.deepEqual([one.body.groups.flavor.name, two.body.groups.flavor.name], ['Sabores — Pastel Gêmeo', 'Sabores — Pastel Gêmeo (2)']);
    assert.notEqual(one.body.groups.flavor.id, two.body.groups.flavor.id);
    const menu = (await call('GET', `/public/store/${A.tenant.slug}`)).body;
    for (const created of [one, two]) assert.equal(group(menuProduct(menu, created.body.product.id), created.body.groups.flavor.name).options[0].name, 'Carne');
    const renamed = await call('PUT', `/products/${two.body.product.id}/model`, admin, { product: { name: 'Pastel Gêmeo Especial' }, model: twin('x').model });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.equal(renamed.body.groups.flavor.name, 'Sabores — Pastel Gêmeo Especial');
    const config = (await prisma.product.findUniqueOrThrow({ where: { id: two.body.product.id } })).modelConfig as { groups: Record<string, string> };
    assert.equal((await prisma.modifierGroup.findUniqueOrThrow({ where: { id: config.groups.size } })).name, 'Tamanho — Pastel Gêmeo Especial', 'every group of the model follows the product name');
    assert.equal(renamed.body.groups.flavor.id, two.body.groups.flavor.id, 'renaming keeps the same group');
    const collide = await call('PUT', `/products/${one.body.product.id}/model`, admin, { product: { name: 'Pastel Gêmeo Especial' }, model: twin('x').model });
    assert.equal(collide.status, 200, JSON.stringify(collide.body));
    assert.equal(collide.body.groups.flavor.name, 'Sabores — Pastel Gêmeo Especial (2)', 'a name taken by another product gets a numeric suffix');
    assert.equal(await prisma.modifierGroup.count({ where: { tenantId: A.tenant.id, name: { startsWith: 'Tamanho — Pastel Gêmeo' } } }), 2);
  });
});
