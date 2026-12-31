import test from 'node:test';
import assert from 'node:assert/strict';
import { aiProviderFromEnv, buildProvider, SelfHostedProvider } from './ai-provider';

test('the model is only used when an RM-controlled server and a model name are configured', () => {
  assert.equal(aiProviderFromEnv({}), null);
  assert.equal(aiProviderFromEnv({ AI_MODEL: 'm' }), null);
  assert.equal(aiProviderFromEnv({ AI_MODEL: 'm', AI_API_KEY: 'k' }), null, 'a key alone no longer selects an external service');
  assert.equal(aiProviderFromEnv({ AI_MODEL: 'm', AI_BASE_URL: 'https://api.openai.com/v1' }), null);
  assert.ok(aiProviderFromEnv({ AI_MODEL: 'm', AI_BASE_URL: 'http://rm-inferencia:8080/v1' }));
  assert.throws(() => buildProvider({ model: 'm', baseUrl: 'https://openrouter.ai/api/v1' }), /AI_ENDPOINT_NOT_CONTROLLED/);
});

test('inference adapter sends system+question and returns trimmed text; errors propagate', async () => {
  let captured: { url: string; body: any; auth: string | null } | null = null;
  const ok = new SelfHostedProvider({ apiKey: 'secret', model: 'm1', baseUrl: 'http://rm-inferencia:8080/v1/', fetchImpl: (async (url: string, init: RequestInit) => {
    captured = { url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get('authorization') };
    return new Response(JSON.stringify({ choices: [{ message: { content: '  Olá!  ' } }] }), { status: 200 });
  }) as unknown as typeof fetch });
  assert.equal(await ok.answer({ system: 'S', question: 'Q' }), 'Olá!');
  assert.equal(captured!.url, 'http://rm-inferencia:8080/v1/chat/completions');
  assert.equal(captured!.auth, 'Bearer secret');
  assert.deepEqual(captured!.body.messages, [{ role: 'system', content: 'S' }, { role: 'user', content: 'Q' }]);
  const bad = new SelfHostedProvider({ apiKey: 'k', model: 'm', baseUrl: 'http://127.0.0.1:8080', fetchImpl: (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch });
  await assert.rejects(bad.answer({ system: 'S', question: 'Q' }));
});
