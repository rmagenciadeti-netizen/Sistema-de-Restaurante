import assert from 'node:assert/strict';
import test from 'node:test';

function session(userId = 'user-1') {
  const store = new Map(userId ? [['rm_restaurant_user', JSON.stringify({ id: userId })]] : []);
  globalThis.window = { location: { pathname: '/dashboard', replace() {} } };
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, removeItem: key => store.delete(key), setItem: (key, value) => store.set(key, value) };
  globalThis.document = { cookie: 'rm_csrf=csrf-token' };
  return store;
}
const reply = (extra = {}) => ({ reply: 'Olá! 😊', intent: 'SOCIAL', topic: 'GREETING', notes: [], links: [], suggestions: ['Como faço uma venda?'], related: [], needsClarification: false, denied: null, usedData: false, context: { turn: 1, greeted: true }, ...extra });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
function serve(handler) {
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body) }); return handler(calls.length); };
  return calls;
}
// A request that stays open until the test releases it.
function hold() {
  const gate = { release: () => {} };
  const calls = serve(() => new Promise(resolve => { gate.release = () => resolve(json(reply())); }));
  return { calls, gate };
}

test('the reply is appended and the memory returned by the server travels with the next message', async () => {
  const { sendToAssistant, assistantSnapshot, resetAssistant } = await import('./assistant.ts');
  session(); resetAssistant();
  const calls = serve(n => json(reply({ context: { turn: n, greeted: true, last: { intent: 'SOCIAL' } } })));
  await sendToAssistant('  Olá!  ', { page: '/dashboard' });
  await sendToAssistant('Como faço uma venda?', { page: '/dashboard', topicId: 'pdv-vender' });
  assert.equal(calls[0].url, '/api-proxy/assistant/chat');
  assert.deepEqual(calls[0].body, { message: 'Olá!', context: { greeted: true }, page: '/dashboard' });
  assert.deepEqual(calls[1].body.context, { turn: 1, greeted: true, last: { intent: 'SOCIAL' } });
  assert.equal(calls[1].body.topicId, 'pdv-vender');
  const { messages, busy } = assistantSnapshot();
  assert.deepEqual(messages.map(message => [message.role, message.text]), [['user', 'Olá!'], ['assistant', 'Olá! 😊'], ['user', 'Como faço uma venda?'], ['assistant', 'Olá! 😊']]);
  assert.deepEqual(messages[1].suggestions, ['Como faço uma venda?']);
  assert.equal(busy, false);
});

test('a failure becomes a friendly message without the technical error, and the conversation goes on', async () => {
  const { sendToAssistant, assistantSnapshot, resetAssistant } = await import('./assistant.ts');
  session(); resetAssistant();
  serve(() => json({ message: 'boom: prisma P2002' }, 500));
  await sendToAssistant('oi');
  const last = assistantSnapshot().messages.at(-1);
  assert.equal(last.failed, true);
  assert.doesNotMatch(last.text, /prisma|boom|P2002/);
  assert.equal(assistantSnapshot().busy, false);
  serve(() => json(reply()));
  await sendToAssistant('oi de novo');
  assert.equal(assistantSnapshot().messages.at(-1).failed, undefined);
});

test('only one message is in flight and a page that is not an in-app path is never sent', async () => {
  const { sendToAssistant, assistantSnapshot, resetAssistant } = await import('./assistant.ts');
  session(); resetAssistant();
  const { calls, gate } = hold();
  const first = sendToAssistant('oi', { page: 'https://example.com/x' });
  assert.equal(assistantSnapshot().busy, true);
  await sendToAssistant('segunda mensagem');
  gate.release(); await first;
  assert.equal(calls.length, 1);
  assert.equal('page' in calls[0].body, false);
  assert.equal(assistantSnapshot().messages.length, 2);
});

test('another sign-in starts a new conversation and the late reply of the previous one is discarded', async () => {
  const { sendToAssistant, assistantSnapshot, resetAssistant } = await import('./assistant.ts');
  const store = session('user-A'); resetAssistant();
  const { gate } = hold();
  const pending = sendToAssistant('oi');
  store.set('rm_restaurant_user', JSON.stringify({ id: 'user-B' }));
  gate.release(); await pending;
  const current = assistantSnapshot();
  assert.equal(current.owner, 'user-B');
  assert.deepEqual(current.messages, []);
  assert.equal(current.busy, false);
});

test('restarting the conversation forgets the memory and drops the reply still on its way', async () => {
  const { sendToAssistant, assistantSnapshot, resetAssistant } = await import('./assistant.ts');
  session(); resetAssistant();
  const { gate } = hold();
  const pending = sendToAssistant('oi');
  resetAssistant();
  gate.release(); await pending;
  assert.deepEqual(assistantSnapshot().messages, []);
  const calls = serve(() => json(reply()));
  await sendToAssistant('olá');
  assert.deepEqual(calls[0].body.context, { greeted: true });
});
