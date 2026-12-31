import assert from 'node:assert/strict';
import test from 'node:test';
import { cacheFriendly, SelfHostedProvider } from '../ai-provider';
import { parseOpenAiResponse, toOpenAiMessages, type ChatMessage } from './chat';

const tools = [{ name: 'search_menu', description: 'x', parameters: { type: 'object', properties: { query: { type: 'string' } } } }];
const convo: ChatMessage[] = [
  { role: 'user', content: 'quero um hambúrguer' }, { role: 'user', content: 'e a taxa?' },
  { role: 'assistant', content: null, toolCalls: [{ id: 'c1', name: 'search_menu', arguments: { query: 'hambúrguer' } }, { id: 'c2', name: 'quote_delivery', arguments: {} }] },
  { role: 'tool', toolCallId: 'c1', name: 'search_menu', content: '{"ok":true}' }, { role: 'tool', toolCallId: 'c2', name: 'quote_delivery', content: '{"ok":true}' },
];

test('chat-completions wire format: tool calls, tool results and response parsing (invalid JSON arguments are reported, not thrown)', () => {
  const wire = toOpenAiMessages('SYS', convo) as any[];
  assert.deepEqual(wire.map(m => m.role), ['system', 'user', 'user', 'assistant', 'tool', 'tool']);
  assert.equal(wire[3].tool_calls[0].function.arguments, '{"query":"hambúrguer"}');
  assert.equal(wire[4].tool_call_id, 'c1');
  const parsed = parseOpenAiResponse({ model: 'm', choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id: 'a', function: { name: 'search_menu', arguments: '{"query":"suco"}' } }, { id: 'b', function: { name: 'x', arguments: '{oops' } }] } }], usage: { prompt_tokens: 11, completion_tokens: 7 } }, 'fallback');
  assert.equal(parsed.finish, 'tool_calls'); assert.deepEqual(parsed.toolCalls[0].arguments, { query: 'suco' }); assert.ok(parsed.toolCalls[1].parseError);
  assert.deepEqual([parsed.inputTokens, parsed.outputTokens, parsed.model], [11, 7, 'm']);
  assert.equal(parseOpenAiResponse({ choices: [{ finish_reason: 'stop', message: { content: ' Olá! ' } }] }, 'f').text, 'Olá!');
});

test('the changing context travels with the conversation, so the server reuses the fixed rules and tools between messages', () => {
  const layout = cacheFriendly('REGRAS\n\nCONTEXTO AGORA\n- hora 10:00', [{ role: 'user', content: 'oi' }, { role: 'assistant', content: 'olá' }, { role: 'user', content: 'quero pedir' }]);
  assert.equal(layout.system, 'REGRAS');
  assert.equal((layout.messages[0] as { content: string }).content, 'oi', 'older messages keep the same bytes, so they stay cached');
  assert.match((layout.messages[2] as { content: string }).content, /CONTEXTO AGORA\n- hora 10:00[\s\S]*quero pedir$/);
  assert.equal(cacheFriendly('sem marcador', convo).messages, convo);
});

test('the adapter sends tools, never follows redirects and reports server errors', async () => {
  let sent: any; let redirect: unknown; let auth: string | null = null;
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body)); redirect = init.redirect; auth = new Headers(init.headers).get('authorization');
    return new Response(JSON.stringify({ model: 'qwen', choices: [{ finish_reason: 'stop', message: { content: 'ok' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
  }) as unknown as typeof fetch;
  const provider = new SelfHostedProvider({ apiKey: '', model: 'qwen', baseUrl: 'http://10.0.0.5:8080/v1', fetchImpl });
  assert.equal((await provider.chat({ system: 's', messages: [{ role: 'user', content: 'oi' }], tools })).text, 'ok');
  assert.equal(sent.tools[0].function.name, 'search_menu');
  assert.equal(redirect, 'error', 'a redirect could leave the RM network');
  assert.equal(auth, null, 'no key, no authorization header');
  assert.deepEqual(sent.chat_template_kwargs, { enable_thinking: false });
  const bad = new SelfHostedProvider({ apiKey: 'k', model: 'm', baseUrl: 'http://127.0.0.1:1/v1', fetchImpl: (async () => new Response('{}', { status: 503 })) as unknown as typeof fetch });
  await assert.rejects(bad.chat({ system: 's', messages: [{ role: 'user', content: 'oi' }] }), /AI provider error 503/);
});
