import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1) and MFA_ENCRYPTION_KEY in the environment, like the other *.integration tests.
const enabled = process.env.RUN_DB_TESTS === '1' && Boolean(process.env.MFA_ENCRYPTION_KEY);

test('NÃO ENVIADAS lists the real reason in Portuguese and ENVIAR FILA only requeues recoverable messages when WhatsApp is connected', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'c'.repeat(32);
  process.env.DEV_DISABLE_MFA = 'true';
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await response.text();
    return { status: response.status, body: (() => { try { return JSON.parse(text); } catch { return null; } })() as any };
  };
  const id = randomBytes(4).toString('hex');
  const tenant = await prisma.tenant.create({ data: { name: `Outbox ${id}`, slug: `outbox-${id}`, status: 'ACTIVE' } });
  const admin = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Admin', email: `outbox-${id}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  await prisma.tenantModule.create({ data: { tenantId: tenant.id, moduleKey: 'wa-marketing' } });
  const token = signAccessToken({ userId: admin.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN });
  const phone = '5511999990001';
  const campaign = await prisma.marketingCampaign.create({ data: { tenantId: tenant.id, name: `Promo ${id}`, body: 'Olá {{nome}}' } });
  const timeoutMessage = await prisma.whatsappMessage.create({
    data: {
      tenantId: tenant.id, toPhone: phone, template: 'free_text', status: 'FAILED',
      dedupKey: `campaign:${campaign.id}:${phone}`, payload: { text: 'Olá Maria', recipientName: 'Maria', campaignId: campaign.id },
      attempts: 3, cycleAttempts: 3, error: 'ETIMEDOUT', errorCode: 'TIMEOUT', lastAttemptAt: new Date(),
    },
  });
  const invalidMessage = await prisma.whatsappMessage.create({
    data: {
      tenantId: tenant.id, toPhone: '5511999990002', template: 'free_text', status: 'FAILED',
      dedupKey: `campaign:${campaign.id}:5511999990002`, payload: { text: 'Olá José', recipientName: 'José' },
      attempts: 1, cycleAttempts: 1, error: 'not registered', errorCode: 'INVALID_NUMBER', lastAttemptAt: new Date(),
    },
  });
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.user.deleteMany({ where: { id: admin.id } });
    await prisma.$disconnect();
  });

  await t.test('overview separates sent/pending/unsent/permanent and explains a disconnected session', async () => {
    const overview = await call('GET', '/whatsapp/comunicacao/outbox/overview', token);
    assert.equal(overview.status, 200, JSON.stringify(overview.body));
    assert.equal(overview.body.totals.failed, 2);
    assert.equal(overview.body.totals.unsent, 1);
    assert.equal(overview.body.totals.permanentFailed, 1);
    assert.equal(overview.body.campaignsWithUnsent, 1);
    assert.equal(overview.body.session.connected, false);
    assert.equal(overview.body.session.message, 'O WhatsApp está desconectado. Reconecte a sessão para continuar os envios.');
  });

  await t.test('NÃO ENVIADAS shows recipient, campaign, content, attempts and the real reason in Portuguese', async () => {
    const list = await call('GET', '/whatsapp/comunicacao/outbox/messages?status=unsent', token);
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.body.total, 2);
    const timeout = list.body.items.find((item: any) => item.id === timeoutMessage.id);
    assert.equal(timeout.recipientName, 'Maria');
    assert.equal(timeout.toPhone, phone);
    assert.equal(timeout.campaignName, campaign.name);
    assert.equal(timeout.content, 'Olá Maria');
    assert.equal(timeout.attempts, 3);
    assert.equal(timeout.statusLabel, 'Não enviada');
    assert.equal(timeout.canRetry, true);
    assert.equal(timeout.error.code, 'TIMEOUT');
    assert.equal(timeout.error.message, 'O WhatsApp demorou para responder. O envio não foi confirmado.');
    assert.equal(timeout.lastError, 'ETIMEDOUT');
    const invalid = list.body.items.find((item: any) => item.id === invalidMessage.id);
    assert.equal(invalid.error.code, 'INVALID_NUMBER');
    assert.equal(invalid.error.message, 'Não foi possível enviar porque o número do destinatário é inválido.');
    assert.equal(invalid.statusLabel, 'Falha definitiva');
    assert.equal(invalid.canRetry, false);
  });

  await t.test('ENVIAR FILA does not pretend to send while WhatsApp is disconnected', async () => {
    const retry = await call('POST', '/whatsapp/comunicacao/outbox/retry', token, {});
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(retry.body.ok, false);
    assert.equal(retry.body.disconnected, true);
    assert.equal(retry.body.recoverable, 1);
    assert.equal(retry.body.message, 'O WhatsApp está desconectado. Reconecte a sessão para continuar os envios.');
    const still = await prisma.whatsappMessage.findUniqueOrThrow({ where: { id: timeoutMessage.id } });
    assert.equal(still.status, 'FAILED');
    assert.equal(still.attempts, 3);
  });

  await t.test('a definitive failure is refused individually with its plain-language reason', async () => {
    const retry = await call('POST', `/whatsapp/comunicacao/outbox/messages/${invalidMessage.id}/retry`, token);
    assert.equal(retry.status, 409);
    assert.equal(retry.body.message, 'Não foi possível enviar porque o número do destinatário é inválido.');
  });

  await t.test('with the session connected ENVIAR FILA requeues the recoverable message and keeps its history', async () => {
    await prisma.whatsappSession.create({ data: { tenantId: tenant.id, status: 'CONNECTED', desired: 'CONNECTED', heartbeatAt: new Date() } });
    const retry = await call('POST', '/whatsapp/comunicacao/outbox/retry', token, {});
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(retry.body.ok, true);
    assert.equal(retry.body.recovered, 1);
    const requeued = await prisma.whatsappMessage.findUniqueOrThrow({ where: { id: timeoutMessage.id } });
    assert.equal(requeued.status, 'QUEUED');
    assert.equal(requeued.attempts, 3, 'attempt history is preserved');
    assert.equal(requeued.cycleAttempts, 0, 'manual recovery restarts the retry cycle');
    assert.ok(requeued.requeuedAt, 'TTL is measured from the manual requeue');
    const untouched = await prisma.whatsappMessage.findUniqueOrThrow({ where: { id: invalidMessage.id } });
    assert.equal(untouched.status, 'FAILED');
  });
});
