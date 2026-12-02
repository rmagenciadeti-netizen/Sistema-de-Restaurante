import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from './api.ts';
import { brDateTime, canCancelRequest, canCopyLink, canResend, classifyFailure, cooldownLeft, listText, normalizeCode, panelQuery, parseSituation, pdfHref, rangeProblem, resendReason, secondsFromMessage, signingProblems } from './signing.ts';

const fail = (status, message, payload = {}) => classifyFailure(new ApiError(message, status, { message, ...payload }));

test('the code input keeps the 6 digits of a pasted code and the form lists what is still missing', () => {
  assert.equal(normalizeCode('123 456'), '123456');
  assert.equal(normalizeCode('12-34-56 78'), '123456');
  assert.equal(normalizeCode('ab12'), '12');
  const form = { fullName: 'João da Silva', cpf: '529.982.247-25', code: '123456', accepted: true };
  assert.deepEqual(signingProblems(form), []);
  assert.deepEqual(signingProblems({ ...form, fullName: 'Jo', cpf: '111.111.111-11', code: '12', accepted: false }), ['o nome completo', 'um CPF válido', 'o código de 6 dígitos', 'o aceite do documento']);
  assert.equal(listText(['o nome', 'o CPF', 'o aceite']), 'o nome, o CPF e o aceite');
});

test('the resend countdown follows the server time and never exceeds the API cooldown', () => {
  const sent = '2026-12-02T10:00:00.000Z'; const at = Date.parse(sent);
  assert.equal(cooldownLeft(sent, at + 10_000), 35);
  assert.equal(cooldownLeft(sent, at + 44_100), 1);
  assert.equal(cooldownLeft(sent, at + 45_000), 0);
  assert.equal(cooldownLeft(sent, at + 3_600_000), 0);
  assert.equal(cooldownLeft(sent, at - 600_000), 45, 'a device clock running behind is capped');
  assert.equal(cooldownLeft(null, at), 0);
  assert.equal(secondsFromMessage('Aguarde 37 segundos para pedir outro código.'), 37);
  assert.equal(secondsFromMessage('Aguarde 1 segundo para pedir outro código.'), 1);
  assert.equal(secondsFromMessage('Limite de códigos por hora atingido. Tente novamente mais tarde.'), null);
});

test('API answers become actions for the page without revealing which factor failed', () => {
  assert.equal(classifyFailure(new TypeError('Failed to fetch')).kind, 'network');
  assert.equal(fail(404, 'Link inválido ou expirado.').kind, 'not-found');
  for (const status of [409, 410]) assert.equal(fail(status, 'Este documento já foi assinado.').kind, 'closed');
  assert.equal(fail(401, 'Peça um código de verificação e informe-o para assinar.', { needsCode: true }).kind, 'needs-code');
  const identity = fail(401, 'Não foi possível confirmar a sua identidade.', { attemptsLeft: 3 });
  assert.deepEqual([identity.kind, identity.attemptsLeft, identity.message], ['identity', 3, 'Não foi possível confirmar a sua identidade. Restam 3 tentativas.']);
  assert.match(fail(401, 'Não foi possível confirmar a sua identidade.', { attemptsLeft: 1 }).message, /Resta 1 tentativa\.$/);
  assert.match(fail(401, 'Não foi possível confirmar a sua identidade.', { attemptsLeft: 0 }).message, /peça um novo código/);
  assert.equal(fail(429, 'Número máximo de tentativas atingido. Peça um novo código.', { needsCode: true }).kind, 'locked');
  const cooldown = fail(429, 'Aguarde 12 segundos para pedir outro código.');
  assert.deepEqual([cooldown.kind, cooldown.wait], ['cooldown', 12]);
  assert.equal(fail(429, 'Limite de códigos por hora atingido. Tente novamente mais tarde.').kind, 'limit');
  assert.match(fail(429, 'Too many requests. Try again later.').message, /Muitas solicitações/);
  assert.equal(fail(400, 'Preencha o nome completo, o CPF, o código recebido e aceite os termos.').kind, 'invalid');
  assert.equal(fail(503, 'O envio do código por e-mail não está disponível no momento. Fale com a RM Agência de TI.').message, 'O envio do código por e-mail não está disponível no momento. Fale com a RM Agência de TI.');
  assert.match(fail(503, 'Service Unavailable').message, /indisponível/);
  assert.equal(fail(500, 'Falha ao comunicar com a API').kind, 'unavailable');
});

test('document links go through the proxy with the token encoded; dates use Brasília time', () => {
  assert.equal(pdfHref('abc_DEF-123'), '/api-proxy/public/contracts/abc_DEF-123/pdf');
  assert.equal(pdfHref('abc/def', true), '/api-proxy/public/contracts/abc%2Fdef/pdf?download=1');
  assert.equal(brDateTime('2026-12-02T04:19:18.000Z', true), '02/12/2026 às 01:19:18');
  assert.equal(brDateTime('2026-12-02T04:19:18.000Z'), '02/12/2026 às 01:19');
  assert.equal(brDateTime(null), '—');
  assert.equal(brDateTime('not a date'), '—');
});

test('panel filters become the query the API expects; the CNPJ goes in q and needs-resend replaces the status', () => {
  const base = { tenantId: '', cnpj: '', from: '', to: '', situation: '' };
  assert.equal(panelQuery(base, 1), 'page=1&pageSize=25');
  const query = new URLSearchParams(panelQuery({ tenantId: '11111111-1111-4111-8111-111111111111', cnpj: ' 11.222.333/0001-81 ', from: '2026-01-01', to: '2026-01-31', situation: 'SIGNED' }, 3));
  assert.deepEqual(Object.fromEntries(query), { page: '3', pageSize: '25', signatureStatus: 'SIGNED', tenantId: '11111111-1111-4111-8111-111111111111', q: '11.222.333/0001-81', from: '2026-01-01', to: '2026-01-31' });
  const resend = new URLSearchParams(panelQuery({ ...base, situation: 'NEEDS_RESEND' }, 1));
  assert.equal(resend.get('needsResend'), 'true'); assert.equal(resend.has('signatureStatus'), false);
  assert.equal(parseSituation('EXPIRED'), 'EXPIRED'); assert.equal(parseSituation('x'), ''); assert.equal(parseSituation(null), '');
  assert.equal(rangeProblem('2026-02-01', '2026-01-31') !== null, true);
  assert.equal(rangeProblem('2026-01-01', ''), null);
});

test('row actions only appear while the row is the contract\'s current request', () => {
  const row = (status, contractStatus) => ({ status, contract: { status: contractStatus } });
  assert.deepEqual([canResend(row('PENDING', 'AWAITING_SIGNATURE')), canResend(row('EXPIRED', 'EXPIRED')), canResend(row('REFUSED', 'REFUSED')), canResend(row('SIGNED', 'SIGNED'))], [true, true, true, true]);
  assert.equal(canResend(row('EXPIRED', 'AWAITING_SIGNATURE')), false, 'replaced by a newer request');
  assert.equal(canResend(row('CANCELLED', 'DRAFT')), false);
  assert.equal(canCopyLink(row('PENDING', 'AWAITING_SIGNATURE')), true);
  assert.equal(canCopyLink(row('SIGNED', 'SIGNED')), false);
  assert.equal(canCancelRequest(row('PENDING', 'AWAITING_SIGNATURE')), true);
  assert.equal(canCancelRequest(row('SIGNED', 'SIGNED')), false);
});

test('pending invitations that need a resend say why, with the same rule as the API indicator', () => {
  const now = Date.parse('2026-12-10T12:00:00.000Z');
  const row = { status: 'PENDING', lastSendError: null, sendCount: 1, viewedAt: null, createdAt: '2026-12-09T12:00:00.000Z' };
  assert.equal(resendReason(row, now), null);
  assert.equal(resendReason({ ...row, lastSendError: 'SMTP recusou' }, now), 'Falha no envio do e-mail');
  assert.equal(resendReason({ ...row, sendCount: 0 }, now), 'Convite ainda não enviado');
  assert.equal(resendReason({ ...row, createdAt: '2026-12-06T12:00:00.000Z' }, now), 'Sem abertura há mais de 3 dias');
  assert.equal(resendReason({ ...row, createdAt: '2026-12-06T12:00:00.000Z', viewedAt: '2026-12-07T12:00:00.000Z' }, now), null);
  assert.equal(resendReason({ ...row, status: 'SIGNED', sendCount: 0 }, now), null);
});
