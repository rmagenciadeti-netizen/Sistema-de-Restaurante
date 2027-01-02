import assert from 'node:assert/strict';
import test from 'node:test';
import { explainTerm, friendlyError, helpFor, plainMessage, plainTerm, statusMeta, TECHNICAL_TERMS } from './interface.ts';

test('interface: statuses speak commercial Portuguese with tone, icon and description', () => {
  assert.equal(statusMeta('PICKED_UP', 'delivery').label, 'Pedido retirado');
  assert.equal(statusMeta('PENDING', 'order').label, 'Aguardando atendimento');
  assert.equal(statusMeta('ACCEPTED', 'order').label, 'Pedido aceito');
  assert.equal(statusMeta('PREPARING', 'order').label, 'Em preparação');
  assert.equal(statusMeta('PICKED_UP', 'delivery').tone, 'blue');
  assert.equal(statusMeta('FAILED', 'print').label, 'Não foi possível concluir');
  assert.equal(statusMeta('FAILED', 'print').tone, 'red');
  assert.equal(statusMeta('QR_READY', 'whatsapp').label, 'Aguardando leitura do QR Code');
  assert.equal(statusMeta('OFFLINE', 'agent').tone, 'red');
  assert.equal(statusMeta(null).label, 'Sem informação');
  assert.ok(statusMeta('DELIVERED', 'delivery').description.length > 10, 'every status explains itself to the merchant');
});

test('interface: raw system codes fall back to readable words instead of staying technical', () => {
  assert.equal(statusMeta('AWAITING_STOCK', 'order').label, 'Awaiting stock');
  assert.equal(statusMeta('SOME_NEW_CODE', 'generic').label, 'Some new code');
});

test('interface: every technical term has a commercial name and explanation', () => {
  for (const item of TECHNICAL_TERMS) {
    assert.ok(item.label.length > 0, `term ${item.term} has a label`);
    assert.ok(item.explanation.length > 15, `term ${item.term} is explained`);
    assert.notEqual(item.label.toLowerCase(), item.term.toLowerCase(), `term ${item.term} is translated`);
  }
  assert.equal(plainTerm('webhook'), 'atualização automática');
  assert.equal(explainTerm('token')?.label, 'chave de acesso');
  assert.equal(explainTerm('unknown-term'), null);
});

test('interface: developer messages are rewritten in plain words', () => {
  assert.equal(plainMessage('Error: webhook failed'), 'atualização automática failed');
  assert.equal(plainMessage('TypeError: api timeout'), 'conexão com o sistema timeout');
  assert.equal(plainMessage(''), '');
});

test('interface: errors explain what happened, what was kept and what to do next', () => {
  const offline = friendlyError(new TypeError('Failed to fetch'));
  assert.equal(offline.title, 'Sem conexão com o sistema');
  assert.match(offline.kept, /Nenhum dado foi perdido/);
  assert.equal(offline.action, 'Tentar novamente');

  const auth = friendlyError('401 Unauthorized');
  assert.equal(auth.title, 'Sua sessão expirou');
  assert.equal(auth.action, 'Entrar novamente');

  const generic = friendlyError('Cadastro inválido');
  assert.equal(generic.title, 'Não foi possível concluir a ação');
  assert.equal(generic.what, 'Cadastro inválido');
  assert.ok(generic.next.length > 10);

  assert.ok(friendlyError('boom').technical.includes('boom'));
  assert.equal(friendlyError(undefined).title, 'Não foi possível concluir a ação');
});

test('interface: contextual help exists for the main merchant tasks', () => {
  for (const topic of ['printAgent', 'deliveryLive', 'whatsapp', 'ai', 'quality', 'scale']) {
    const help = helpFor(topic);
    assert.ok(help, `help topic ${topic} exists`);
    assert.ok(help.summary.length > 20);
    assert.ok(help.steps.length >= 3);
  }
  assert.equal(helpFor('unknown'), null);
});
