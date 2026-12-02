import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1).
const enabled = process.env.RUN_DB_TESTS === '1';

const providerAnswer = {
  uf: 'SP', cep: '01310100', cnpj: '11222333000181', email: null, porte: 'MICRO EMPRESA', bairro: 'BELA VISTA', numero: '1000', municipio: 'SAO PAULO', logradouro: 'PAULISTA', descricao_tipo_de_logradouro: 'AVENIDA',
  cnae_fiscal: 5611201, complemento: 'SALA 12', razao_social: 'RESTAURANTE SABOR DA CASA LTDA', nome_fantasia: 'SABOR DA CASA', ddd_telefone_1: '1133334444', natureza_juridica: 'Sociedade Empresária Limitada', codigo_natureza_juridica: 2062,
  cnae_fiscal_descricao: 'Restaurantes e similares', cnaes_secundarios: [{ codigo: 5620104, descricao: 'Fornecimento de alimentos preparados preponderantemente para consumo domiciliar' }], data_inicio_atividade: '2015-03-02',
  data_situacao_cadastral: '2015-03-02', descricao_situacao_cadastral: 'ATIVA', identificador_matriz_filial: 1, qsa: [{ nome_socio: 'NAO DEVE VAZAR' }],
};
const stateRegistrations = { razao_social: 'RESTAURANTE SABOR DA CASA LTDA', estabelecimento: { cnpj: '11222333000181', inscricoes_estaduais: [{ inscricao_estadual: '110042490114', ativo: true, estado: { sigla: 'SP' } }] } };

test('company registry: CNPJ lookup, sealed legal representative, uniqueness and commercial conditions', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'r'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64');
  process.env.DEV_DISABLE_MFA = 'true';
  const { app } = await import('../index');
  const { clearCnpjLookupCache } = await import('../lib/cnpj-lookup');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const realFetch = globalThis.fetch;
  let providers: 'ok' | 'notfound' | 'down' = 'ok';
  // Only the public registry services are answered by fixtures; calls to the local API pass through.
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('https://brasilapi.com.br') || url.startsWith('https://publica.cnpj.ws') || url.startsWith('https://receitaws.com.br')) {
      if (providers === 'down') return new Response('{}', { status: 503 });
      if (providers === 'notfound') return new Response('{}', { status: 404 });
      return Response.json(url.startsWith('https://brasilapi') ? providerAnswer : stateRegistrations);
    }
    return realFetch(input, init);
  }) as typeof fetch;
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const response = await realFetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, body: (await response.json().catch(() => null)) as any };
  };

  const id = randomBytes(4).toString('hex');
  const master = await prisma.user.create({ data: { name: 'Master', email: `master-${id}@test.local`, passwordHash: 'x', role: UserRole.MASTER_ADMIN } });
  const masterToken = signAccessToken({ userId: master.id, tenantId: null, unitId: null, role: UserRole.MASTER_ADMIN });
  const tenantA = await prisma.tenant.create({ data: { name: `Cadastro A ${id}`, slug: `cad-a-${id}`, status: 'ACTIVE' } });
  const tenantB = await prisma.tenant.create({ data: { name: `Cadastro B ${id}`, slug: `cad-b-${id}`, status: 'ACTIVE' } });
  const adminA = await prisma.user.create({ data: { tenantId: tenantA.id, name: 'Admin A', email: `admin-a-${id}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const adminAToken = signAccessToken({ userId: adminA.id, tenantId: tenantA.id, unitId: null, role: UserRole.ADMIN });
  t.after(async () => {
    globalThis.fetch = realFetch;
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorUserId: master.id }, { tenantId: { in: [tenantA.id, tenantB.id] } }] } });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenantA.id, tenantB.id] } } });
    await prisma.user.deleteMany({ where: { id: master.id } });
    await prisma.$disconnect();
  });

  await t.test('only the master administrator reaches the registry; restaurants never do', async () => {
    assert.equal((await call('GET', `/company-registry/${tenantA.id}`)).status, 401);
    for (const [method, path, body] of [['GET', `/company-registry/${tenantA.id}`], ['PUT', `/company-registry/${tenantA.id}`, { company: { legalName: 'X' } }], ['POST', '/company-registry/cnpj-lookup', { cnpj: '11.222.333/0001-81' }], ['GET', `/company-registry/${tenantA.id}/commercial-terms`], ['GET', `/company-registry/${tenantA.id}/readiness`]] as const) {
      assert.equal((await call(method, path, adminAToken, body)).status, 403, `${method} ${path}`);
    }
    assert.equal((await call('GET', `/company-registry/${randomBytes(16).toString('hex')}`, masterToken)).status, 404);
  });

  await t.test('CNPJ lookup: real-service answer normalized, validated first, errors leave manual entry open', async () => {
    clearCnpjLookupCache();
    const ok = await call('POST', '/company-registry/cnpj-lookup', masterToken, { cnpj: '11.222.333/0001-81' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.legalName, 'RESTAURANTE SABOR DA CASA LTDA');
    assert.equal(ok.body.registrationStatus, 'ATIVA');
    assert.equal(ok.body.openedAt, '2015-03-02');
    assert.equal(ok.body.legalNature, '206-2 - Sociedade Empresária Limitada');
    assert.deepEqual(ok.body.mainCnae, { code: '5611-2/01', description: 'Restaurantes e similares' });
    assert.equal(ok.body.secondaryCnaes.length, 1);
    assert.deepEqual(ok.body.stateRegistrations, [{ number: '110042490114', state: 'SP', active: true }]);
    assert.equal(ok.body.street, 'AVENIDA PAULISTA');
    assert.equal(JSON.stringify(ok.body).includes('NAO DEVE VAZAR'), false, 'partners are never returned');
    assert.ok(await prisma.auditLog.findFirst({ where: { actorUserId: master.id, action: 'CNPJ_LOOKUP' } }), 'every lookup is audited');
    assert.equal((await call('POST', '/company-registry/cnpj-lookup', masterToken, { cnpj: '11.222.333/0001-80' })).status, 400, 'a wrong check digit never reaches the service');
    clearCnpjLookupCache(); providers = 'notfound';
    const missing = await call('POST', '/company-registry/cnpj-lookup', masterToken, { cnpj: '00.000.000/0001-91' });
    assert.equal(missing.status, 404); assert.equal(missing.body.manual, true);
    clearCnpjLookupCache(); providers = 'down';
    const down = await call('POST', '/company-registry/cnpj-lookup', masterToken, { cnpj: '33.000.167/0001-01' });
    assert.equal(down.status, 502); assert.equal(down.body.manual, true); assert.match(down.body.message, /manualmente/);
    providers = 'ok';
  });

  await t.test('saving the full registry: shared company data in settings, Receita fields and contacts in the profile, CPF/RG sealed', async () => {
    const saved = await call('PUT', `/company-registry/${tenantA.id}`, masterToken, {
      company: { cnpj: '11.222.333/0001-81', legalName: 'RESTAURANTE SABOR DA CASA LTDA', tradeName: 'Sabor da Casa', stateRegistration: '110.042.490.114', municipalRegistration: '4455', legalNature: '206-2 - Sociedade Empresária Limitada', companySize: 'MICRO EMPRESA', openedAt: '2015-03-02', registrationStatus: 'ATIVA', mainCnae: { code: '5611-2/01', description: 'Restaurantes e similares' }, secondaryCnaes: [{ code: '5620-1/04', description: 'Fornecimento de alimentos preparados' }], email: 'contato@sabordacasa.com.br', phone: '1133334444', whatsapp: '11999990000' },
      address: { zip: '01310-100', street: 'AVENIDA PAULISTA', number: '1000', complement: 'SALA 12', district: 'BELA VISTA', city: 'SAO PAULO', state: 'sp', country: 'Brasil' },
      legalRep: { name: 'João da Silva Pereira', cpf: '529.982.247-25', rg: '12.345.678-9', role: 'Sócio-administrador', email: 'joao@sabordacasa.com.br', phone: '11988887777', whatsapp: '11988887777' },
      finance: { name: 'Maria Souza', email: 'financeiro@sabordacasa.com.br', phone: '1133334444', whatsapp: '' },
      lookup: { source: 'brasilapi+cnpjws', checkedAt: new Date().toISOString() },
    });
    assert.equal(saved.status, 200);
    const registry = saved.body.registry;
    assert.equal(registry.company.cnpj, '11.222.333/0001-81');
    assert.equal(registry.address.state, 'SP');
    assert.equal(registry.legalRep.cpfMasked, '***.982.247-**');
    assert.equal(registry.legalRep.hasCpf, true);
    assert.equal(registry.legalRep.hasRg, true);
    assert.equal(JSON.stringify(saved.body).includes('52998224725'), false, 'the CPF never comes back in clear');
    assert.equal(JSON.stringify(saved.body).includes('12.345.678-9'), false, 'the RG never comes back in clear');
    assert.equal(registry.lookup.source, 'brasilapi+cnpjws');
    assert.equal(registry.company.secondaryCnaes.length, 1);
    assert.ok(saved.body.changedFields.includes('legalRep.cpf'));
    // The restaurant app keeps reading the same company data (settings.company), now filled by the registry.
    const settings = await prisma.tenantSettings.findUniqueOrThrow({ where: { tenantId: tenantA.id } });
    const company = (settings.settings as any).company;
    assert.equal(company.document, '11.222.333/0001-81'); assert.equal(company.legalName, 'RESTAURANTE SABOR DA CASA LTDA'); assert.equal(company.zip, '01310-100'); assert.equal(company.address, 'AVENIDA PAULISTA');
    // Sealed at rest: the database never holds the CPF/RG digits.
    const profile = await prisma.tenantProfile.findUniqueOrThrow({ where: { tenantId: tenantA.id } });
    assert.ok(profile.legalRepCpfSealed?.startsWith('v1:')); assert.equal(profile.legalRepCpfSealed?.includes('52998224725'), false);
    assert.ok(profile.legalRepRgSealed?.startsWith('v1:'));
    assert.equal(profile.stateRegistration, '110.042.490.114'); assert.equal(profile.mainCnaeCode, '5611-2/01'); assert.equal(profile.openedAt?.toISOString().slice(0, 10), '2015-03-02');
    // The audit log records which fields changed, never their values.
    const audits = await prisma.auditLog.findMany({ where: { tenantId: tenantA.id, action: 'COMPANY_REGISTRY_UPDATED' } });
    assert.equal(audits.length, 1);
    assert.equal(JSON.stringify(audits[0].metadata).includes('529'), false);
    assert.equal(JSON.stringify(audits[0].metadata).includes('João'), false);
    // The read side returns the same, and a partial update keeps everything else.
    const partial = await call('PUT', `/company-registry/${tenantA.id}`, masterToken, { finance: { email: 'contas@sabordacasa.com.br' } });
    assert.equal(partial.body.registry.finance.email, 'contas@sabordacasa.com.br'); assert.equal(partial.body.registry.finance.name, 'Maria Souza'); assert.equal(partial.body.registry.legalRep.hasCpf, true);
    assert.deepEqual(partial.body.changedFields, ['finance.email']);
    assert.equal((await call('GET', `/company-registry/${tenantA.id}`, masterToken)).body.registry.company.legalName, 'RESTAURANTE SABOR DA CASA LTDA');
    // CPF can be cleared on purpose; omitting it never clears it.
    assert.equal((await call('PUT', `/company-registry/${tenantA.id}`, masterToken, { legalRep: { cpf: null } })).body.registry.legalRep.hasCpf, false);
    assert.equal((await call('PUT', `/company-registry/${tenantA.id}`, masterToken, { legalRep: { cpf: '529.982.247-25' } })).body.registry.legalRep.hasCpf, true);
  });

  await t.test('validation and uniqueness', async () => {
    const bad = (body: unknown) => call('PUT', `/company-registry/${tenantB.id}`, masterToken, body);
    assert.equal((await bad({ company: { cnpj: '11.222.333/0001-80' } })).status, 400);
    assert.equal((await bad({ legalRep: { cpf: '111.111.111-11' } })).status, 400);
    assert.equal((await bad({ address: { zip: '123' } })).status, 400);
    assert.equal((await bad({ address: { state: 'XYZ' } })).status, 400);
    assert.equal((await bad({ company: { email: 'sem-arroba' } })).status, 400);
    assert.equal((await bad({ company: { phone: '12' } })).status, 400);
    const duplicate = await bad({ company: { cnpj: '11222333000181' } });
    assert.equal(duplicate.status, 409); assert.match(duplicate.body.message, /CNPJ/);
    assert.equal((await bad({ company: { cnpj: '12.ABC.345/01DE-35' } })).status, 200, 'the alphanumeric CNPJ (2026) is accepted');
    assert.equal((await call('PUT', `/company-registry/${tenantA.id}`, masterToken, { company: { cnpj: '11.222.333/0001-81' } })).status, 200, 'a company can keep its own CNPJ');
  });

  await t.test('commercial conditions: loyalty, dates, validation and the penalty simulation', async () => {
    const empty = await call('GET', `/company-registry/${tenantA.id}/commercial-terms`, masterToken);
    assert.equal(empty.status, 200); assert.equal(empty.body.hasLicense, false);
    assert.ok(empty.body.problems.some((item: any) => item.field === 'license'));
    assert.equal((await call('PUT', `/company-registry/${tenantA.id}/commercial-terms`, masterToken, { hasLoyalty: true })).status, 400, 'loyalty needs its period');
    assert.equal((await call('PUT', `/company-registry/${tenantA.id}/commercial-terms`, masterToken, { indeterminateTerm: false })).status, 400, 'a fixed term needs its duration');
    assert.equal((await call('PUT', `/company-registry/${tenantA.id}/commercial-terms`, masterToken, { dueDay: 32 })).status, 400);
    const saved = await call('PUT', `/company-registry/${tenantA.id}/commercial-terms`, masterToken, {
      setupDiscount: 300, setupPaymentDate: '2026-12-10', firstMonthlyDueDate: '2027-01-10', dueDay: 10, billingStartsAt: '2027-01-01', paymentMethod: 'PIX', contractStartsAt: '2026-12-10', indeterminateTerm: false, termMonths: 12, autoRenew: true,
      hasLoyalty: true, loyaltyMonths: 12, loyaltyStartsAt: '2026-12-10', loyaltyPenaltyPercent: 30,
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.terms.loyaltyEndsAt, '2027-12-09', 'the loyalty end is calculated from the start and the months');
    assert.equal(saved.body.terms.paymentMethod, 'PIX');
    await prisma.tenantLicense.create({ data: { tenantId: tenantA.id, status: 'ACTIVE', billingPeriod: 'MONTHLY', contractedPrice: 449.55, setupFee: 1500 } });
    const penalty = await call('GET', `/company-registry/${tenantA.id}/loyalty-penalty?date=2027-06-15`, masterToken);
    assert.equal(penalty.status, 200);
    assert.equal(penalty.body.applicable, true); assert.equal(penalty.body.remainingInstallments, 5); assert.equal(penalty.body.monthly, 449.55); assert.equal(penalty.body.percent, 30);
    assert.equal(penalty.body.amount, 674.33, 'multa = parcelas restantes × mensalidade × 30%');
    assert.equal((await call('GET', `/company-registry/${tenantA.id}/loyalty-penalty?date=2028-01-01`, masterToken)).body.amount, 0);
    // Turning loyalty off clears its dates, so a stale period can never reach a contract.
    const off = await call('PUT', `/company-registry/${tenantA.id}/commercial-terms`, masterToken, { hasLoyalty: false });
    assert.equal(off.body.terms.loyaltyStartsAt, null); assert.equal(off.body.terms.loyaltyEndsAt, null); assert.equal(off.body.terms.loyaltyMonths, null);
    const none = await call('GET', `/company-registry/${tenantA.id}/loyalty-penalty?date=2027-06-15`, masterToken);
    assert.equal(none.body.applicable, false); assert.equal(none.body.amount, 0); assert.match(none.body.reason, /não possui fidelidade/);
    assert.ok(await prisma.auditLog.findFirst({ where: { tenantId: tenantA.id, action: 'COMMERCIAL_TERMS_UPDATED' } }));
  });
});
