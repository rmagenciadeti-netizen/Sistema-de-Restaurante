import test from 'node:test';
import assert from 'node:assert/strict';
import { Prisma, type PrismaClient } from '@prisma/client';
import { digitsOf, dispatchCampaign, enqueueCampaignMessage, isScheduleDue, renderCampaignBody, REPORT_KINDS, runBirthdaySends } from './wa-comunicacao';

const duplicate = () => new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: '5.22.0' });

test('campaign body replaces the customer name and drops the placeholder when the name is unknown', () => {
  assert.equal(renderCampaignBody('Oi {{nome}}! Hoje tem promoção.', 'Maria Silva'), 'Oi Maria Silva! Hoje tem promoção.');
  assert.equal(renderCampaignBody('Oi {{nome}}, bom dia!', null), 'Oi bom dia!');
  assert.equal(renderCampaignBody('Sem variável', 'Ana'), 'Sem variável');
});

test('phone digits are stripped for the outbox', () => {
  assert.equal(digitsOf('(11) 99999-8888'), '11999998888');
  assert.equal(digitsOf('+55 21 98888-7777'), '5521988887777');
});

test('report kinds are the four supported WhatsApp reports', () => {
  assert.deepEqual(REPORT_KINDS.map(item => item.kind), ['HOURLY', 'CASH_CLOSE', 'DAILY', 'FINANCIAL']);
});

test('campaign send respects opt-out, uses a per-campaign dedup key and never throws on a duplicate', async () => {
  const created: Prisma.WhatsappMessageCreateInput[] = [];
  const events: Record<string, unknown>[] = [];
  const db = {
    whatsappConversation: { findFirst: async () => null }, // no opt-out row exists
    marketingCampaignEvent: { upsert: async ({ create }: { create: Record<string, unknown> }) => { events.push(create); return {}; } },
    whatsappMessage: { create: async ({ data }: { data: Prisma.WhatsappMessageCreateInput }) => { created.push(data); return { id: `m${created.length}` }; } },
  } as unknown as PrismaClient;

  assert.equal(await enqueueCampaignMessage(db, { tenantId: 't1', campaignId: 'k1', phone: '(11) 99999-8888', body: 'Oi {{nome}}!', customerName: 'Ana' }), 'QUEUED');
  assert.equal(created.length, 1);
  assert.equal((created[0] as any).dedupKey, 'campaign:k1:11999998888');
  assert.equal((created[0] as any).payload.text, 'Oi Ana!');

  const duplicateDb = { ...db, whatsappMessage: { create: async () => { throw duplicate(); } } } as unknown as PrismaClient;
  assert.equal(await enqueueCampaignMessage(duplicateDb, { tenantId: 't1', campaignId: 'k1', phone: '11999998888', body: 'Oi' }), 'QUEUED');

  const optedOutDb = { ...db, whatsappConversation: { findFirst: async () => ({ id: 'c1' }) } } as unknown as PrismaClient;
  const before = created.length;
  assert.equal(await enqueueCampaignMessage(optedOutDb, { tenantId: 't1', campaignId: 'k2', phone: '11999998888', body: 'Oi' }), 'SKIPPED');
  assert.equal(created.length, before, 'opted-out customer receives nothing');
  assert.equal(events.at(-1)?.status, 'SKIPPED');
});

test('dispatchCampaign filters audience by orders and recency and counts skipped', async () => {
  const sent: string[] = [];
  const db = {
    marketingCampaign: {
      findFirst: async () => ({ id: 'k1', tenantId: 't1', unitId: null, onlyOptedIn: true, audienceMinOrders: 2, audienceDaysSince: 30, body: 'Oi {{nome}}', startedAt: null }),
      update: async () => ({}),
    },
    customer: { findMany: async () => [
      { id: 'c1', name: 'Ana', phone: '11999990001', _count: { orders: 5 } },
      { id: 'c2', name: 'Bia', phone: '11999990002', _count: { orders: 1 } },
      { id: 'c3', name: 'Caio', phone: '11999990003', _count: { orders: 3 } },
    ] },
    order: { findMany: async () => [{ customerId: 'c1' }] }, // c3 has no recent order (sleeping customer)
    whatsappConversation: { findFirst: async () => null },
    marketingCampaignEvent: { upsert: async () => ({}) },
    whatsappMessage: { create: async ({ data }: { data: { toPhone: string } }) => { sent.push(data.toPhone); return { id: 'm' }; } },
  } as unknown as PrismaClient;
  const result = await dispatchCampaign(db, 't1', 'k1');
  assert.deepEqual(result, { total: 1, queued: 1, skipped: 0 });
  assert.deepEqual(sent, ['11999990001']);
});

test('birthdays only congratulate the matching calendar day, once per day', async () => {
  const keys: string[] = [];
  const db = {
    tenant: { findUnique: async () => ({ name: 'RM Teste' }) },
    customer: { findMany: async () => [
      { name: 'Ana Souza', phone: '11999990001', birthDate: new Date('1990-12-30T00:00:00Z') },
      { name: 'Bia Lima', phone: '11999990002', birthDate: new Date('1988-07-15T00:00:00Z') },
    ] },
    whatsappMessage: { create: async ({ data }: { data: { dedupKey?: string; payload?: { text?: string } } }) => { keys.push(`${data.dedupKey}|${data.payload?.text}`); return { id: 'm' }; } },
  } as unknown as PrismaClient;
  const queued = await runBirthdaySends(db, 't1', 'UTC', new Date('2026-12-30T12:00:00Z'));
  assert.equal(queued, 1);
  assert.match(keys[0], /^birthday:2026-12-30:11999990001\|Feliz aniversário, Ana!/);
  const dedupDb = { ...db, whatsappMessage: { create: async () => { throw duplicate(); } } } as unknown as PrismaClient;
  assert.equal(await runBirthdaySends(dedupDb, 't1', 'UTC', new Date('2026-12-30T13:00:00Z')), 0);
});

test('schedule due rule: daily at hour:minute, hourly at the minute of every hour', () => {
  assert.equal(isScheduleDue('DAILY', '20:00', 20 * 60 + 0), true);
  assert.equal(isScheduleDue('DAILY', '20:00', 20 * 60 + 59), true);
  assert.equal(isScheduleDue('DAILY', '20:00', 19 * 60 + 59), false);
  assert.equal(isScheduleDue('HOURLY', '00:15', 9 * 60 + 15), true);
  assert.equal(isScheduleDue('HOURLY', '00:15', 9 * 60 + 14), false);
  assert.equal(isScheduleDue('CASH_CLOSE', '23:30', 23 * 60 + 5), false);
});
