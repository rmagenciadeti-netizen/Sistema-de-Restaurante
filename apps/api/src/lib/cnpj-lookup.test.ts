import test from 'node:test';
import assert from 'node:assert/strict';
import { clearCnpjLookupCache, cnpjLookupStatus, CnpjLookupError, lookupCnpj } from './cnpj-lookup';

// Trimmed copies of real answers (Banco do Brasil, 00.000.000/0001-91) from BrasilAPI and CNPJ.ws.
const brasilApi = {
  uf: 'DF', cep: '70040912', cnpj: '00000000000191', email: null, porte: 'DEMAIS', bairro: 'ASA NORTE', numero: 'SN', municipio: 'BRASILIA', logradouro: 'SAUN QUADRA 5 BLOCO B TORRE I, II, III',
  cnae_fiscal: 6422100, complemento: 'ANDAR T I SL S101 A S1602   T II SL C101 A C1602', razao_social: 'BANCO DO BRASIL SA', nome_fantasia: 'DIRECAO GERAL', ddd_telefone_1: '6134939002',
  cnaes_secundarios: [{ codigo: 6499999, descricao: 'Outras atividades de serviços financeiros não especificadas anteriormente' }, { codigo: 0, descricao: '' }],
  natureza_juridica: 'Sociedade de Economia Mista', codigo_natureza_juridica: 2038, situacao_cadastral: 2, data_situacao_cadastral: '2005-11-03', cnae_fiscal_descricao: 'Bancos múltiplos, com carteira comercial',
  data_inicio_atividade: '1966-08-01', identificador_matriz_filial: 1, descricao_situacao_cadastral: 'ATIVA', descricao_tipo_de_logradouro: 'QUADRA', qsa: [{ nome_socio: 'NAO DEVE VAZAR' }],
};
const cnpjWs = {
  razao_social: 'BANCO DO BRASIL SA', porte: { id: '05', descricao: 'Demais' }, natureza_juridica: { id: '2038', descricao: 'Sociedade de Economia Mista' }, socios: [{ nome: 'NAO DEVE VAZAR' }],
  estabelecimento: {
    cnpj: '00000000000191', tipo: 'Matriz', nome_fantasia: 'DIRECAO GERAL', situacao_cadastral: 'Ativa', data_situacao_cadastral: '2005-11-03', data_inicio_atividade: '1966-08-01',
    tipo_logradouro: 'QUADRA', logradouro: 'SAUN QUADRA 5 BLOCO B TORRE I, II, III', numero: 'SN', complemento: 'ANDAR T I', bairro: 'ASA NORTE', cep: '70040912', ddd1: '61', telefone1: '34939002',
    email: 'SECEX@BB.COM.BR', atividade_principal: { id: '6422100', descricao: 'Bancos múltiplos, com carteira comercial' }, atividades_secundarias: [{ id: '6499999', descricao: 'Outras atividades' }],
    cidade: { nome: 'Brasília' }, estado: { sigla: 'DF' }, inscricoes_estaduais: [{ inscricao_estadual: '0809427800174', ativo: true, estado: { sigla: 'DF' } }],
  },
};
const receitaWs = {
  status: 'OK', cnpj: '00.000.000/0001-91', nome: 'BANCO DO BRASIL SA', fantasia: 'DIRECAO GERAL', situacao: 'ATIVA', abertura: '01/08/1966', porte: 'DEMAIS', tipo: 'MATRIZ',
  natureza_juridica: '203-8 - Sociedade de Economia Mista', atividade_principal: [{ code: '64.22-1-00', text: 'Bancos múltiplos, com carteira comercial' }], atividades_secundarias: [],
  logradouro: 'SAUN QUADRA 5', numero: 'SN', complemento: '', bairro: 'ASA NORTE', municipio: 'BRASILIA', uf: 'DF', cep: '70.040-912', telefone: '(61) 3493-9002', email: 'x@bb.com.br',
};

type Call = { url: string; headers: Record<string, string> };
function fakeFetch(routes: Record<string, () => Response | Promise<Response>>) {
  const calls: Call[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const route = Object.entries(routes).find(([host]) => url.includes(host));
    if (!route) throw new Error(`unexpected request ${url}`);
    return route[1]();
  }) as typeof fetch;
  return { impl, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const VALID = '00.000.000/0001-91';

test('normalizes BrasilAPI and enriches it with the state registrations from CNPJ.ws', async () => {
  clearCnpjLookupCache();
  const { impl, calls } = fakeFetch({ 'brasilapi.com.br': () => json(brasilApi), 'publica.cnpj.ws': () => json(cnpjWs) });
  const result = await lookupCnpj(VALID, { fetchImpl: impl, env: {} });
  assert.equal(result.cnpj, '00000000000191');
  assert.equal(result.legalName, 'BANCO DO BRASIL SA');
  assert.equal(result.tradeName, 'DIRECAO GERAL');
  assert.equal(result.registrationStatus, 'ATIVA');
  assert.equal(result.openedAt, '1966-08-01');
  assert.equal(result.legalNature, '203-8 - Sociedade de Economia Mista');
  assert.equal(result.companySize, 'DEMAIS');
  assert.deepEqual(result.mainCnae, { code: '6422-1/00', description: 'Bancos múltiplos, com carteira comercial' });
  assert.deepEqual(result.secondaryCnaes, [{ code: '6499-9/99', description: 'Outras atividades de serviços financeiros não especificadas anteriormente' }]);
  assert.deepEqual(result.stateRegistrations, [{ number: '0809427800174', state: 'DF', active: true }]);
  assert.equal(result.zip, '70040912');
  assert.equal(result.street, 'QUADRA SAUN QUADRA 5 BLOCO B TORRE I, II, III');
  assert.equal(result.complement, 'ANDAR T I SL S101 A S1602 T II SL C101 A C1602');
  assert.equal(result.district, 'ASA NORTE');
  assert.equal(result.city, 'BRASILIA');
  assert.equal(result.state, 'DF');
  assert.equal(result.phone, '6134939002');
  assert.equal(result.email, 'secex@bb.com.br', 'blank fields are filled from the second provider');
  assert.equal(result.branchType, 'MATRIZ');
  assert.deepEqual(result.sources, ['brasilapi', 'cnpjws']);
  assert.equal(JSON.stringify(result).includes('NAO DEVE VAZAR'), false, 'the partners list is never copied');
  assert.ok(calls.every(call => /^RM-Restaurant/.test(call.headers['User-Agent'])), 'BrasilAPI answers 403 without a User-Agent');
  assert.ok(calls.some(call => call.url === 'https://brasilapi.com.br/api/cnpj/v1/00000000000191'));
});

test('keeps the leading zero of CNAE codes that providers send as numbers (Petrobras: 600001 -> 0600-0/01)', async () => {
  clearCnpjLookupCache();
  const { impl } = fakeFetch({ 'brasilapi.com.br': () => json({ ...brasilApi, cnae_fiscal: 600001, cnaes_secundarios: [{ codigo: 4930202, descricao: 'x' }, { codigo: 910600, descricao: 'y' }] }), 'publica.cnpj.ws': () => json({}, 500) });
  const result = await lookupCnpj(VALID, { fetchImpl: impl, env: {} });
  assert.equal(result.mainCnae?.code, '0600-0/01');
  assert.deepEqual(result.secondaryCnaes.map(item => item.code), ['4930-2/02', '0910-6/00']);
});

test('falls back to CNPJ.ws and then ReceitaWS when the primary service is down', async () => {
  clearCnpjLookupCache();
  const down = fakeFetch({ 'brasilapi.com.br': () => json({}, 503), 'publica.cnpj.ws': () => json(cnpjWs) });
  const viaWs = await lookupCnpj(VALID, { fetchImpl: down.impl, env: {} });
  assert.deepEqual(viaWs.sources, ['cnpjws']);
  assert.equal(viaWs.stateRegistrations[0].number, '0809427800174');
  assert.equal(viaWs.registrationStatus, 'ATIVA');

  clearCnpjLookupCache();
  const both = fakeFetch({ 'brasilapi.com.br': () => { throw new Error('timeout'); }, 'publica.cnpj.ws': () => json({}, 429), 'receitaws.com.br': () => json(receitaWs) });
  const viaReceita = await lookupCnpj(VALID, { fetchImpl: both.impl, env: {} });
  assert.deepEqual(viaReceita.sources, ['receitaws']);
  assert.equal(viaReceita.openedAt, '1966-08-01');
  assert.equal(viaReceita.zip, '70040912');
  assert.equal(viaReceita.mainCnae?.code, '6422-1/00');
  assert.equal(viaReceita.phone, '6134939002');
});

test('maps invalid, unknown and unavailable answers to distinct errors so the screen can offer manual entry', async () => {
  clearCnpjLookupCache();
  const never = fakeFetch({});
  await assert.rejects(lookupCnpj('11.111.111/1111-11', { fetchImpl: never.impl, env: {} }), (error: unknown) => error instanceof CnpjLookupError && error.code === 'INVALID' && error.status === 400);
  assert.equal(never.calls.length, 0, 'an invalid CNPJ never reaches a provider');

  const unknown = fakeFetch({ 'brasilapi.com.br': () => json({ message: 'CNPJ não encontrado' }, 404), 'publica.cnpj.ws': () => json({}, 404) });
  await assert.rejects(lookupCnpj(VALID, { fetchImpl: unknown.impl, env: {} }), (error: unknown) => error instanceof CnpjLookupError && error.code === 'NOT_FOUND' && error.status === 404);
  assert.ok(!unknown.calls.some(call => call.url.includes('receitaws')), 'a 404 from the primary is authoritative: no fallback');

  const limited = fakeFetch({ 'brasilapi.com.br': () => json({}, 429), 'publica.cnpj.ws': () => json({}, 429), 'receitaws.com.br': () => json({}, 429) });
  await assert.rejects(lookupCnpj(VALID, { fetchImpl: limited.impl, env: {} }), (error: unknown) => error instanceof CnpjLookupError && error.code === 'RATE_LIMITED' && error.status === 429);

  const dead = fakeFetch({ 'brasilapi.com.br': () => json({}, 500), 'publica.cnpj.ws': () => { throw new Error('network'); }, 'receitaws.com.br': () => new Response('<html>', { status: 200 }) });
  await assert.rejects(lookupCnpj(VALID, { fetchImpl: dead.impl, env: {} }), (error: unknown) => error instanceof CnpjLookupError && error.code === 'UNAVAILABLE' && error.status === 502);
});

test('caches answers and coalesces concurrent lookups of the same CNPJ', async () => {
  clearCnpjLookupCache();
  const { impl, calls } = fakeFetch({ 'brasilapi.com.br': async () => { await new Promise(resolve => setTimeout(resolve, 20)); return json(brasilApi); }, 'publica.cnpj.ws': () => json(cnpjWs) });
  const [first, second] = await Promise.all([lookupCnpj(VALID, { fetchImpl: impl, env: {} }), lookupCnpj('00000000000191', { fetchImpl: impl, env: {} })]);
  assert.equal(first.legalName, second.legalName);
  assert.equal(calls.length, 2, 'one call per provider, not per lookup');
  await lookupCnpj(VALID, { fetchImpl: impl, env: {} });
  assert.equal(calls.length, 2, 'served from cache');
  first.legalName = 'MUTATED';
  assert.equal((await lookupCnpj(VALID, { fetchImpl: impl, env: {} })).legalName, 'BANCO DO BRASIL SA', 'callers get copies');
});

test('credentials stay on the server: sent only to their provider and never echoed', async () => {
  clearCnpjLookupCache();
  const env = { CNPJ_WS_TOKEN: 'secret-ws-token', RECEITAWS_TOKEN: 'secret-rw-token', CNPJ_LOOKUP_PROVIDERS: 'cnpjws,receitaws' } as NodeJS.ProcessEnv;
  const { impl, calls } = fakeFetch({ 'comercial.cnpj.ws': () => json({}, 500), 'receitaws.com.br': () => json({}, 500) });
  const error = await lookupCnpj(VALID, { fetchImpl: impl, env }).catch(cause => cause as CnpjLookupError);
  assert.ok(error instanceof CnpjLookupError);
  assert.equal(String(error.message).includes('secret'), false);
  assert.equal(calls[0].url, 'https://comercial.cnpj.ws/cnpj/00000000000191');
  assert.equal(calls[0].headers.x_api_token, 'secret-ws-token');
  assert.equal(calls[1].headers.Authorization, 'Bearer secret-rw-token');
  const status = cnpjLookupStatus(env);
  assert.deepEqual(status.providers, [{ name: 'cnpjws', authenticated: true }, { name: 'receitaws', authenticated: true }]);
  assert.equal(JSON.stringify(status).includes('secret'), false);
});

// Real network (public Receita Federal data through BrasilAPI/CNPJ.ws). Off by default; run with RUN_NETWORK_TESTS=1.
test('live lookup against the public services', { skip: process.env.RUN_NETWORK_TESTS !== '1' }, async () => {
  clearCnpjLookupCache();
  const result = await lookupCnpj(VALID);
  assert.equal(result.legalName, 'BANCO DO BRASIL SA');
  assert.equal(result.state, 'DF');
  assert.ok(result.mainCnae?.code);
});
