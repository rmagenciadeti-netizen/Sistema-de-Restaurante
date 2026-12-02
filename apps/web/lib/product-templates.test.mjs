import assert from 'node:assert/strict';
import test from 'node:test';

test('product templates are consistent and attach only missing groups', async t => {
  const { productTemplates, attachTemplateGroups } = await import('./product-templates.ts');
  const names = new Set();
  for (const template of productTemplates) for (const group of template.groups) {
    assert.ok(group.minSelect <= group.maxSelect && group.maxSelect <= group.options.length + 50, group.name);
    assert.equal(new Set(group.options).size, group.options.length, `${group.name}: duplicate options`);
    assert.ok(group.minSelect <= group.options.length, group.name);
    assert.equal(names.has(group.name.toLowerCase()), false, `${group.name} is shared by two templates`);
    names.add(group.name.toLowerCase());
  }
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    calls.push([init.method ?? 'GET', String(url).replace('/api-proxy', ''), init.body ? JSON.parse(init.body) : undefined]);
    const path = String(url);
    if (path.endsWith('/catalog/modifier-groups') && !init.method) return Response.json({ items: [{ id: 'g-size', name: 'tamanho da pizza' }], total: 1 });
    if (path.endsWith('/catalog/modifier-groups')) return Response.json({ id: `new-${calls.length}` }, { status: 201 });
    return Response.json({});
  });
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  await attachTemplateGroups('p1', productTemplates.find(item => item.key === 'pizza').groups);
  const created = calls.filter(([method, path]) => method === 'POST' && path === '/catalog/modifier-groups');
  assert.equal(created.length, 2, 'the existing size group is reused case-insensitively');
  const put = calls.find(([method]) => method === 'PUT');
  assert.equal(put[1], '/catalog/products/p1/modifier-groups');
  assert.equal(put[2].groupIds.length, 3);
  calls.length = 0;
  await attachTemplateGroups('p2', []);
  assert.equal(calls.length, 0, 'templates without groups make no requests');
});

test('the selector offers the eight models in the requested order, each with its emoji or its own illustration', async () => {
  const { productTemplates, findTemplate, BASIC_TEMPLATE_KEY } = await import('./product-templates.ts');
  assert.deepEqual(productTemplates.map(template => [template.label, template.icon || template.image?.src]), [
    ['Cadastro básico (sem modelo)', '📋'], ['Modelo de pizza', '🍕'], ['Modelo de hambúrguer', '🍔'], ['Modelo de açaí', '/product-templates/acai.webp'],
    ['Modelo de sushi', '🍣'], ['Modelo de prato feito / marmita', '🍱'], ['Modelo de pastel', '/product-templates/pastel.webp'], ['Modelo de combo', '🍔🥤'],
  ]);
  assert.equal(productTemplates[0].key, BASIC_TEMPLATE_KEY, 'the basic registration is the default and first option');
  assert.deepEqual(productTemplates.map(template => template.key), ['basic', 'pizza', 'burger', 'acai', 'sushi', 'meal', 'pastel', 'combo']);
  assert.deepEqual(productTemplates.filter(template => template.model).map(template => [template.key, template.model]), [['acai', 'acai'], ['pastel', 'pastel']], 'only açaí and pastel have their own complete form');
  assert.deepEqual(productTemplates.filter(template => template.groups.length > 0).map(template => template.key), ['pizza', 'burger', 'sushi', 'meal'], 'the previous models keep attaching their groups');
  assert.equal(findTemplate('pastel').image.alt, 'Pastel brasileiro dourado e crocante'); assert.equal(findTemplate('acai').image.alt, 'Tigela de açaí com frutas e acompanhamentos');
  assert.equal(findTemplate('nope'), null);
  assert.equal(new Set(productTemplates.map(template => template.key)).size, 8);
});

test('the açaí and pastel illustrations are stored in the app (not temporary URLs) and are real 640x640 WebP files', async () => {
  const { readFileSync } = await import('node:fs'); const { resolve } = await import('node:path');
  const { productTemplates } = await import('./product-templates.ts');
  for (const template of productTemplates.filter(item => item.image)) {
    assert.match(template.image.src, /^\/product-templates\/[a-z]+\.webp$/, 'served from /public, same origin, no external or signed URL');
    const file = readFileSync(resolve(import.meta.dirname, '..', 'public', template.image.src.slice(1)));
    assert.equal(file.toString('ascii', 0, 4), 'RIFF'); assert.equal(file.toString('ascii', 8, 12), 'WEBP');
    const chunk = file.toString('ascii', 12, 16);
    const size = chunk === 'VP8X' ? [1 + file.readUIntLE(24, 3), 1 + file.readUIntLE(27, 3)] : chunk === 'VP8 ' ? [file.readUInt16LE(26) & 0x3fff, file.readUInt16LE(28) & 0x3fff] : [1 + (file.readUInt32LE(21) & 0x3fff), 1 + ((file.readUInt32LE(21) >> 14) & 0x3fff)];
    assert.deepEqual(size, [640, 640], template.key);
    assert.ok(file.length > 10_000 && file.length < 150_000, `${template.key}: ${file.length} bytes`);
  }
});

test('the selector shows every model as a radio option with its picture, and the form of açaí and pastel opens with a header that identifies it', async () => {
  const React = (await import('react')).default; const { renderToStaticMarkup } = await import('react-dom/server');
  const { TemplatePicker, ModelBanner } = await import('../components/product-models/template-picker.tsx');
  const { productTemplates, findTemplate } = await import('./product-templates.ts');
  const html = value => renderToStaticMarkup(React.createElement(TemplatePicker, { label: 'Começar de um modelo', value, onChange() {} }));
  const basic = html('basic');
  assert.match(basic, /<legend[^>]*>Começar de um modelo<\/legend>/); assert.match(basic, /role="radiogroup"/);
  assert.equal([...basic.matchAll(/type="radio"/g)].length, 8);
  assert.deepEqual([...basic.matchAll(/<span class="text-sm font-semibold[^>]*>([^<]+)<\/span>/g)].map(match => match[1]), productTemplates.map(template => template.label), 'same order as the list');
  assert.equal([...basic.matchAll(/checked=""/g)].length, 1); assert.match(basic, /value="basic"[^>]*checked=""|checked=""[^>]*value="basic"/);
  assert.match(basic, /<img src="\/product-templates\/acai\.webp" alt="Tigela de açaí com frutas e acompanhamentos"/); assert.match(basic, /<img src="\/product-templates\/pastel\.webp" alt="Pastel brasileiro dourado e crocante"/);
  assert.equal([...basic.matchAll(/<img /g)].length, 2, 'only the two models with their own picture use one');
  for (const emoji of ['📋', '🍕', '🍔', '🍣', '🍱', '🍔🥤']) assert.ok(basic.includes(`>${emoji}</span>`), emoji);
  const selected = value => html(value).split('<label').filter(label => label.includes('Selecionado')).map(label => label.match(/value="([^"]+)"/)[1]);
  for (const template of productTemplates) assert.deepEqual(selected(template.key), [template.key], 'exactly the chosen model is marked');
  assert.match(html('pastel'), /value="pastel"[^>]*checked=""|checked=""[^>]*value="pastel"/);

  const banner = (key, editing) => renderToStaticMarkup(React.createElement(ModelBanner, { template: findTemplate(key), editing }));
  assert.match(banner('acai'), /data-testid="model-banner"/); assert.match(banner('acai'), /src="\/product-templates\/acai\.webp"/); assert.match(banner('acai'), /Cadastro com o modelo/); assert.match(banner('acai'), /Modelo de açaí/);
  assert.match(banner('pastel', true), /src="\/product-templates\/pastel\.webp"/); assert.match(banner('pastel', true), /Editando com o modelo/); assert.match(banner('pastel', true), /Modelo de pastel/);
});
