import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { applyLookup, areaFromQuery, contractAreas, contractPdfPath, emptyRegistryForm, eventLabel, eventLabels, identityPatch, isValidCpf, loyaltyEndFor, maskCpf, maskPhone, metadataText, registryPayload, registryToForm, slugify, validateRegistry } from './contracts.ts';

const lookup = {
  cnpj: '11222333000181', legalName: 'RESTAURANTE SABOR LTDA', tradeName: 'Sabor da Casa', registrationStatus: 'ATIVA', registrationStatusDate: '2020-01-02', openedAt: '2015-03-04', legalNature: 'Sociedade Empresária Limitada', companySize: 'ME',
  mainCnae: { code: '5611-2/01', description: 'Restaurantes e similares' }, secondaryCnaes: [{ code: '5620-1/04', description: 'Fornecimento de alimentos preparados' }],
  stateRegistrations: [{ number: '111', state: 'RJ', active: true }, { number: '222', state: 'SP', active: true }, { number: '333', state: 'SP', active: false }],
  zip: '01310100', street: 'Avenida Paulista', number: '1000', complement: 'Sala 2', district: 'Bela Vista', city: 'São Paulo', state: 'SP', country: 'Brasil', email: 'contato@sabor.example', phone: '1133334444', branchType: 'MATRIZ', sources: ['brasilapi', 'cnpj.ws'], fetchedAt: '2026-11-22T12:00:00.000Z',
};

test('PESQUISAR CNPJ fills the registry from the Receita Federal answer and keeps what was typed', () => {
  const filled = applyLookup({ ...emptyRegistryForm }, lookup);
  assert.equal(filled.cnpj, '11.222.333/0001-81');
  assert.equal(filled.legalName, 'RESTAURANTE SABOR LTDA');
  assert.equal(filled.name, 'Sabor da Casa', 'the display name falls back to the trade name');
  assert.equal(filled.slug, 'sabor-da-casa');
  assert.equal(filled.stateRegistration, '222', 'the active state registration of the company state wins');
  assert.equal(filled.zip, '01310-100');
  assert.equal(filled.phone, '(11) 3333-4444');
  assert.equal(filled.mainCnaeCode, '5611-2/01');
  assert.equal(filled.secondaryCnaes.length, 1);
  assert.equal(filled.lookupSource, 'brasilapi+cnpj.ws');
  const typed = applyLookup({ ...emptyRegistryForm, name: 'Minha loja', slug: 'minha-loja', email: 'dono@loja.example', phone: '(21) 99999-0000' }, lookup);
  assert.deepEqual([typed.name, typed.slug, typed.email, typed.phone], ['Minha loja', 'minha-loja', 'dono@loja.example', '(21) 99999-0000']);
  const partial = applyLookup({ ...filled, street: 'Rua antiga' }, { ...lookup, street: '', secondaryCnaes: [] });
  assert.equal(partial.street, 'Rua antiga', 'an empty field in the answer never erases data');
  assert.equal(partial.secondaryCnaes.length, 1);
});

test('the payload never sends CPF/RG that were not typed (the API only returns them masked) and normalises the rest', () => {
  const form = { ...applyLookup({ ...emptyRegistryForm }, lookup), repName: 'Maria Souza', repEmail: 'MARIA@Loja.example' };
  const payload = registryPayload(form);
  assert.equal('cpf' in payload.legalRep, false);
  assert.equal('rg' in payload.legalRep, false);
  assert.equal(payload.legalRep.email, 'maria@loja.example');
  assert.equal(payload.address.state, 'SP');
  assert.deepEqual(payload.company.mainCnae, { code: '5611-2/01', description: 'Restaurantes e similares' });
  assert.equal(payload.lookup.source, 'brasilapi+cnpj.ws');
  const typed = registryPayload({ ...form, repCpf: '529.982.247-25', repRg: '12.345.678-9' });
  assert.equal(typed.legalRep.cpf, '529.982.247-25');
  assert.equal(typed.legalRep.rg, '12.345.678-9');
  assert.equal(registryPayload({ ...emptyRegistryForm }).company.mainCnae, null);
  assert.equal('lookup' in registryPayload({ ...emptyRegistryForm }), false);
});

test('the stored registry loads into the form with empty CPF/RG inputs', () => {
  const view = {
    tenantId: 't1', name: 'Sabor', slug: 'sabor', company: { cnpj: '11.222.333/0001-81', legalName: 'X', tradeName: 'Y', activity: '', stateRegistration: '', municipalRegistration: '', legalNature: '', companySize: '', openedAt: '', registrationStatus: 'ATIVA', mainCnae: null, secondaryCnaes: [], email: '', phone: '', whatsapp: '' },
    address: { zip: '', street: '', number: '', complement: '', district: '', city: '', state: '', country: 'Brasil' }, legalRep: { name: 'Maria', cpfMasked: '***.***.***-25', hasCpf: true, rgMasked: '', hasRg: false, role: 'Sócia', email: '', phone: '', whatsapp: '' },
    finance: { name: '', email: '', phone: '', whatsapp: '' }, lookup: { checkedAt: null, source: null },
  };
  const form = registryToForm(view, { plan: 'PRO' });
  assert.deepEqual([form.name, form.slug, form.plan, form.repName, form.repCpf, form.repRg], ['Sabor', 'sabor', 'PRO', 'Maria', '', '']);
  assert.deepEqual(identityPatch(form, { name: 'Sabor', slug: 'sabor', plan: 'PRO' }), {});
  assert.deepEqual(identityPatch({ ...form, name: ' Novo ', plan: 'PREMIUM' }, { name: 'Sabor', slug: 'sabor', plan: 'PRO' }), { name: 'Novo', plan: 'PREMIUM' });
});

test('registry validation points at each invalid field', () => {
  const ok = { ...emptyRegistryForm, name: 'Sabor', slug: 'sabor', cnpj: '11.222.333/0001-81', zip: '01310-100', state: 'SP', email: 'a@b.co', phone: '(11) 3333-4444', repCpf: '529.982.247-25' };
  assert.deepEqual(validateRegistry(ok), {});
  const bad = validateRegistry({ ...ok, name: ' ', slug: 'Sabor da Casa', cnpj: '11.222.333/0001-80', zip: '123', state: 'SPP', email: 'sem-arroba', phone: '123', repCpf: '111.111.111-11', openedAt: '04/03/2015', finEmail: 'x@' });
  assert.deepEqual(Object.keys(bad).sort(), ['cnpj', 'email', 'finEmail', 'name', 'openedAt', 'phone', 'repCpf', 'slug', 'state', 'zip']);
  assert.deepEqual(validateRegistry({ ...emptyRegistryForm, name: 'Sabor', slug: 'sabor' }), {}, 'every registry field except the identity is optional');
});

test('CPF helpers', () => {
  assert.equal(isValidCpf('529.982.247-25'), true);
  assert.equal(isValidCpf('529.982.247-26'), false);
  assert.equal(isValidCpf('000.000.000-00'), false);
  assert.equal(maskCpf('52998224725'), '529.982.247-25');
  assert.equal(maskPhone('11999998888'), '(11) 99999-8888');
  assert.equal(slugify('  Padaria Pão & Cia. — Centro '), 'padaria-pao-cia-centro');
});

test('loyalty end = start + N months - 1 day, with month ends clamped like the API', () => {
  assert.equal(loyaltyEndFor('2026-12-10', 12), '2027-12-09');
  assert.equal(loyaltyEndFor('2026-01-01', 12), '2026-12-31');
  assert.equal(loyaltyEndFor('2026-01-31', 1), '2026-02-27');
  assert.equal(loyaltyEndFor('2024-01-31', 1), '2024-02-28', 'leap year');
  assert.equal(loyaltyEndFor('', 12), '');
  assert.equal(loyaltyEndFor('2026-12-10', 0), '');
});

test('the management screen opens each area from the sidebar query and ignores unknown values', () => {
  assert.equal(areaFromQuery('SIGNED'), 'SIGNED');
  assert.equal(areaFromQuery('template'), 'template');
  assert.equal(areaFromQuery('hack'), 'ALL');
  assert.equal(areaFromQuery(null), 'ALL');
  assert.equal(new Set(contractAreas.map(area => area.key)).size, contractAreas.length);
});

test('event metadata is shown in Portuguese with formatted values', () => {
  assert.equal(metadataText({ version: 1, legalReviewed: true, templateVersion: 2 }), 'versão: 1 · revisão jurídica aprovada: sim · versão do modelo: 2');
  assert.equal(metadataText({ previousStatus: 'AWAITING_SIGNATURE', reason: 'Cliente desistiu' }), 'situação anterior: Aguardando assinatura · motivo: Cliente desistiu');
  assert.equal(metadataText({ previousMonthly: 350, newMonthly: 420.5, addedKeys: ['whatsapp', 'kds'], source: 'ADDON_ADD', effectiveDate: '2026-12-10' }), 'mensalidade anterior: R$ 350,00 · nova mensalidade: R$ 420,50 · módulos acrescentados: whatsapp, kds · origem: Módulo adicional liberado · vigência do aditivo: 10/12/2026');
  assert.equal(metadataText({ signatureHash: 'a'.repeat(64), nested: { a: 1 }, empty: '', none: null, list: [] }), `hash da assinatura: ${'a'.repeat(12)}…`);
  assert.equal(metadataText({ source: 'MANUAL' }), 'origem: geração manual');
  assert.equal(metadataText(null), '');
});

test('PDF links carry the variant, version and disposition', () => {
  assert.equal(contractPdfPath('c1'), '/contracts/c1/pdf?');
  assert.equal(contractPdfPath('c1', { variant: 'signed', download: true }), '/contracts/c1/pdf?variant=signed&disposition=attachment');
  assert.equal(contractPdfPath('c1', { version: 2 }), '/contracts/c1/pdf?version=2');
});

test('every event type the API records has a readable label', () => {
  const root = new URL('../../api/src/', import.meta.url);
  const files = [...readdirSync(new URL('lib/contracts/', root)).filter(name => name.endsWith('.ts') && !/test|fixture/.test(name)).map(name => new URL(`lib/contracts/${name}`, root)), new URL('routes/contracts.ts', root), new URL('routes/public-contracts.ts', root)];
  const emitted = new Set();
  for (const file of files) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const at = line.indexOf('addEvent(');
      if (at < 0 || line.includes('function addEvent')) continue;
      for (const match of line.slice(at).matchAll(/'([A-Z][A-Z_]{3,})'/g)) emitted.add(match[1]);
    }
  }
  assert.ok(emitted.size >= 15, `found the event types in the API sources (${emitted.size})`);
  for (const type of emitted) assert.ok(eventLabels[type], `missing label for ${type}`);
  assert.equal(eventLabel('SOMETHING_NEW'), 'SOMETHING_NEW', 'unknown types are shown as they are');
});
