import test from 'node:test';
import assert from 'node:assert/strict';
import { automaticRetryAllowed, classifyDeliveryError, describeDeliveryError, isRecoverableMessage } from './delivery-errors';

test('known technical reasons are classified into a clear Portuguese message', () => {
  assert.equal(classifyDeliveryError('Connection Closed'), 'DISCONNECTED');
  assert.equal(classifyDeliveryError('ETIMEDOUT'), 'TIMEOUT');
  assert.equal(classifyDeliveryError('not registered'), 'INVALID_NUMBER');
  assert.equal(classifyDeliveryError('Rate limit exceeded'), 'RATE_LIMIT');
  assert.equal(classifyDeliveryError('401 Unauthorized'), 'AUTH');
  assert.equal(classifyDeliveryError('WhatsApp refused: 400'), 'REJECTED');
  assert.equal(classifyDeliveryError('EXPIRED'), 'EXPIRED');
  assert.equal(classifyDeliveryError('NOT_ON_WHATSAPP'), 'INVALID_NUMBER');
});

test('every category has the requested plain-language explanation and guidance', () => {
  assert.equal(describeDeliveryError('DISCONNECTED').message, 'O WhatsApp está desconectado. Reconecte a sessão para continuar os envios.');
  assert.equal(describeDeliveryError('TIMEOUT').message, 'O WhatsApp demorou para responder. O envio não foi confirmado.');
  assert.equal(describeDeliveryError('INVALID_NUMBER').message, 'Não foi possível enviar porque o número do destinatário é inválido.');
  assert.equal(describeDeliveryError('RATE_LIMIT').message, 'O WhatsApp aplicou um limite temporário de envios. Uma nova tentativa será realizada.');
  assert.equal(describeDeliveryError('AUTH').message, 'A sessão perdeu a autenticação. É necessário reconectar o WhatsApp.');
  assert.equal(describeDeliveryError('REJECTED').message, 'O WhatsApp recusou o envio desta mensagem.');
  for (const code of ['DISCONNECTED', 'TIMEOUT', 'INVALID_NUMBER', 'RATE_LIMIT', 'AUTH', 'REJECTED', 'EXPIRED', 'OPT_OUT', 'DISABLED', 'EMPTY_MESSAGE', 'UNKNOWN_TEMPLATE', 'UNKNOWN']) {
    assert.ok(describeDeliveryError(code).guidance.length > 10, `${code} needs guidance`);
  }
});

test('an unknown cause is never invented', () => {
  const info = describeDeliveryError('some brand new provider failure');
  assert.equal(info.code, 'UNKNOWN');
  assert.equal(info.message, 'A causa do erro não foi identificada.');
});

test('permanent failures are not auto-retried but stay recoverable only when WhatsApp allows a new attempt', () => {
  assert.equal(automaticRetryAllowed('INVALID_NUMBER'), false);
  assert.equal(automaticRetryAllowed('REJECTED'), false);
  assert.equal(automaticRetryAllowed('AUTH'), false);
  assert.equal(automaticRetryAllowed('TIMEOUT'), true);
  assert.equal(automaticRetryAllowed('RATE_LIMIT'), true);
  assert.equal(automaticRetryAllowed('DISCONNECTED'), true);
  assert.equal(isRecoverableMessage({ status: 'FAILED', errorCode: 'INVALID_NUMBER' }), false);
  assert.equal(isRecoverableMessage({ status: 'FAILED', errorCode: 'AUTH' }), true);
  assert.equal(isRecoverableMessage({ status: 'FAILED', error: 'EXPIRED' }), true);
  assert.equal(isRecoverableMessage({ status: 'SENT', errorCode: 'TIMEOUT' }), false);
});
