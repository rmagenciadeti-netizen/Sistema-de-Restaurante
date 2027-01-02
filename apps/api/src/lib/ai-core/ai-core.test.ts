import test from 'node:test';
import assert from 'node:assert/strict';
import { AiEndpointError, extractProbeBody, normalizeAiEndpoint, probeAiEndpoint } from './endpoint-guard';
import { scoreKnowledge, queryTokens } from './memory';
import { allowedToolsForAgent, deterministicTeacherAnswer, splitSteps, summarizeAnswer } from './engine';
import { AGENT_TEMPLATES, TOOL_CONTRACT_BY_NAME, templatesForModules } from './catalog';
import { estimateCost, priceMapFromConnections } from './monitor';

test('endpoint guard rejects metadata targets, embedded credentials and non-http protocols', () => {
  assert.throws(() => normalizeAiEndpoint('ftp://ia.example.com'), (error: unknown) => error instanceof AiEndpointError && error.code === 'AI_ENDPOINT_PROTOCOL');
  assert.throws(() => normalizeAiEndpoint('https://user:pass@ia.example.com/v1'), (error: unknown) => error instanceof AiEndpointError && error.code === 'AI_ENDPOINT_CREDENTIALS');
  assert.throws(() => normalizeAiEndpoint('http://169.254.169.254/latest/meta-data'), (error: unknown) => error instanceof AiEndpointError && error.code === 'AI_ENDPOINT_BLOCKED');
  assert.throws(() => normalizeAiEndpoint('https://metadata.google.internal/v1'), (error: unknown) => error instanceof AiEndpointError && error.code === 'AI_ENDPOINT_BLOCKED');
  assert.throws(() => normalizeAiEndpoint('not a url'), (error: unknown) => error instanceof AiEndpointError && error.code === 'AI_ENDPOINT_INVALID');
  assert.equal(normalizeAiEndpoint('https://ia.example.com/v1/#section').toString(), 'https://ia.example.com/v1/');
});

test('probe performs a real request and never leaks the key in the result', async () => {
  let seenUrl = ''; let seenAuth = '';
  const okFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    seenUrl = String(url); seenAuth = String((init?.headers as Record<string, string>)?.authorization ?? '');
    return new Response(JSON.stringify({ data: [{ id: 'modelo-a' }, { id: 'modelo-b' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const ok = await probeAiEndpoint({ endpoint: 'https://ia.example.com/v1', protocol: 'OPENAI_COMPATIBLE', apiKey: 'secret-key-123', fetchImpl: okFetch });
  assert.equal(ok.ok, true); assert.equal(seenUrl, 'https://ia.example.com/v1/models'); assert.equal(seenAuth, 'Bearer secret-key-123');
  assert.deepEqual(ok.models, ['modelo-a', 'modelo-b']); assert.equal(JSON.stringify(ok).includes('secret-key-123'), false);

  const ollama = extractProbeBody({ models: [{ name: 'llama3' }], version: '0.1' }, 'OLLAMA');
  assert.deepEqual(ollama, { models: ['llama3'], version: '0.1' });

  const refused = await probeAiEndpoint({ endpoint: 'https://ia.example.com/v1', protocol: 'OPENAI_COMPATIBLE', apiKey: 'secret-key-123', fetchImpl: (async () => new Response('no', { status: 401 })) as typeof fetch });
  assert.equal(refused.ok, false); assert.equal(refused.status, 401); assert.equal(JSON.stringify(refused).includes('secret-key-123'), false);

  const redirect = await probeAiEndpoint({ endpoint: 'https://ia.example.com/v1', protocol: 'OPENAI_COMPATIBLE', fetchImpl: (async () => new Response(null, { status: 302 })) as typeof fetch });
  assert.equal(redirect.ok, false); assert.match(redirect.detail, /redirecionamento/);

  const boom = await probeAiEndpoint({ endpoint: 'https://ia.example.com/v1', protocol: 'OPENAI_COMPATIBLE', fetchImpl: (async () => { throw new Error('down'); }) as typeof fetch });
  assert.equal(boom.ok, false); assert.match(boom.detail, /Não foi possível conectar/);
});

test('knowledge relevance ranks title and tags above body and ignores accents/case', () => {
  assert.deepEqual(queryTokens('Como funciona o PDV?'), ['como', 'funciona', 'pdv']);
  const entries = [
    { title: 'Estoque e compras', content: 'Ficha técnica e insumos do restaurante.', tags: ['estoque'] },
    { title: 'Pedidos, PDV e mesas', content: 'No PDV o atendente abre o caixa.', tags: ['pdv', 'mesa'] },
    { title: 'Fiscal', content: 'Documento fiscal e tributos.', tags: [] },
  ];
  const scored = entries.map(entry => ({ title: entry.title, score: scoreKnowledge('como abrir o caixa no pdv', entry) })).sort((a, b) => b.score - a.score);
  assert.equal(scored[0].title, 'Pedidos, PDV e mesas'); assert.equal(scored[2].score, 0);

  const noMatch = entries.map(entry => scoreKnowledge('assunto inexistente', entry));
  assert.deepEqual(noMatch, [0, 0, 0]);
});

test('deterministic teacher answer only uses retrieved knowledge and admits when it does not know', () => {
  const answer = deterministicTeacherAnswer('vendedor', [{ title: 'RM Vendedor IA no WhatsApp', content: 'Interpreta a mensagem do cliente.' }]);
  assert.match(answer, /RM Vendedor IA/); assert.match(answer, /Interpreta a mensagem do cliente/);
  const unknown = deterministicTeacherAnswer('fusão nuclear', []);
  assert.match(unknown, /Não encontrei este assunto na base de conhecimento do RM/);
  assert.deepEqual(splitSteps('- passo um\n2) passo dois\n\n passo três'), ['passo um', 'passo dois', 'passo três']);
  assert.equal(summarizeAnswer('a'.repeat(300), 50).length, 50);
});

test('agent tools are restricted to registered read-only contracts', () => {
  assert.deepEqual(allowedToolsForAgent(['sales.summary', 'invented.tool', 42, 'finance.overview']), ['sales.summary', 'finance.overview']);
  assert.deepEqual(allowedToolsForAgent(null), []);
});

test('templates are provisioned by active module and always include infrastructure', () => {
  const keys = templatesForModules(['financial', 'intelligence']).map(template => template.key);
  assert.ok(keys.includes('financeiro')); assert.ok(keys.includes('professor')); assert.ok(keys.includes('infraestrutura'));
  assert.equal(keys.includes('vendedor'), false);
  assert.equal(new Set(AGENT_TEMPLATES.map(template => template.key)).size, AGENT_TEMPLATES.length, 'agent keys are unique');
  const seller = AGENT_TEMPLATES.find(template => template.key === 'vendedor');
  assert.equal(seller?.module, 'wa-seller'); assert.equal(seller?.channel, 'WHATSAPP');
});

test('support and coordination agent uses the intelligence module and only registered read-only tools', () => {
  const support = AGENT_TEMPLATES.find(template => template.key === 'suporte');
  assert.ok(support, 'support template exists');
  assert.equal(support.module, 'intelligence');
  assert.equal(support.channel, 'WEB');
  assert.ok(templatesForModules(['intelligence']).some(template => template.key === 'suporte'));
  assert.equal(templatesForModules(['financial']).some(template => template.key === 'suporte'), false);
  assert.deepEqual(support.tools.filter(name => !TOOL_CONTRACT_BY_NAME.has(name)), []);
  assert.ok(support.tools.length > 0);
  assert.match(support.systemPrompt, /confirmação explícita/);
});

test('cost is estimated only when a price table is configured', () => {
  assert.equal(estimateCost(1000, 1000, undefined), null);
  assert.equal(estimateCost(1000, 500, { inputPer1k: 2, outputPer1k: 4 }), 4);
  const map = priceMapFromConnections([
    { model: 'm1', settings: { inputPricePer1k: 1.5, outputPricePer1k: 3 } },
    { model: 'm2', settings: { inputPricePer1k: 'x' } },
    { model: null, settings: { inputPricePer1k: 1 } },
  ]);
  assert.deepEqual([...map.keys()], ['m1']);
});
