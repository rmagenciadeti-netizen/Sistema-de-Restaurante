import test from 'node:test';
import assert from 'node:assert/strict';
import { Prisma, type PrismaClient } from '@prisma/client';
import { addDaysToDay, BIRTHDAY_DEFAULT_MESSAGE, campaignAudience, digitsOf, dispatchCampaign, enqueueCampaignMessage, isScheduleDue, localDayStart, nextScheduledRun, renderBirthdayBody, renderCampaignBody, renderTemplate, REPORT_KINDS, runBirthdaySends, scheduleSlotFor, syncCampaignEventStatus } from './wa-comunicacao';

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
    whatsappConversation: { findMany: async () => [] },
    whatsappMessage: { create: async ({ data }: { data: { dedupKey?: string; payload?: { text?: string } } }) => { keys.push(`${data.dedupKey}|${data.payload?.text}`); return { id: 'm' }; } },
  } as unknown as PrismaClient;
  const queued = await runBirthdaySends(db, 't1', 'UTC', new Date('2026-12-30T12:00:00Z'));
  assert.equal(queued, 1);
  assert.equal(keys[0], 'birthday:2026-12-30:11999990001|Olá, Ana! 🎉 Hoje é um dia especial! A equipe do RM Teste deseja um Feliz Aniversário!');
  const dedupDb = { ...db, whatsappMessage: { create: async () => { throw duplicate(); } } } as unknown as PrismaClient;
  assert.equal(await runBirthdaySends(dedupDb, 't1', 'UTC', new Date('2026-12-30T13:00:00Z')), 0);
});

test('birthdays skip customers who opted out and honour an explicit reference day', async () => {
  const keys: string[] = [];
  const db = {
    tenant: { findUnique: async () => ({ name: 'RM Teste' }) },
    customer: { findMany: async () => [
      { name: 'Ana Souza', phone: '11999990001', birthDate: new Date('1990-12-30T00:00:00Z') },
      { name: 'Caio Dias', phone: '11999990003', birthDate: new Date('1995-12-30T00:00:00Z') },
    ] },
    whatsappConversation: { findMany: async () => [{ phone: '11999990003' }] }, // Caio asked not to receive messages
    whatsappMessage: { create: async ({ data }: { data: { dedupKey?: string } }) => { keys.push(String(data.dedupKey)); return { id: 'm' }; } },
  } as unknown as PrismaClient;
  // 23:30 in São Paulo is already the next day in UTC: the override keeps the local calendar day.
  const queued = await runBirthdaySends(db, 't1', 'America/Sao_Paulo', new Date('2026-12-31T02:30:00Z'), '2026-12-30');
  assert.equal(queued, 1);
  assert.deepEqual(keys, ['birthday:2026-12-30:11999990001']);
});

test('schedule slots recover a pass after the scheduled minute (15-minute worker ticks)', () => {
  const tz = 'America/Sao_Paulo';
  // Daily at 20:55: a tick at 21:00 local still covers today's slot, and 21:15 gets the same slot label.
  const late = scheduleSlotFor('DAILY', '20:55', new Date('2026-12-30T23:00:00Z'), tz); // 20:00 local -> not due
  assert.equal(late, null);
  const due = scheduleSlotFor('DAILY', '20:55', new Date('2026-12-31T00:00:00Z'), tz); // 21:00 local
  assert.equal(due?.slot, '2026-12-30');
  // Hourly at minute 55: tick at :00 covers the previous hour's slot; tick at :10 the same slot.
  const hourly = scheduleSlotFor('HOURLY', '00:55', new Date('2026-12-31T00:00:00Z'), tz); // 21:00 local -> 20:55 slot
  assert.equal(hourly?.slot, '2026-12-30:20');
  const next = scheduleSlotFor('HOURLY', '00:55', new Date('2026-12-31T00:10:00Z'), tz); // 21:10 local -> still 20:55 slot
  assert.equal(next?.slot, '2026-12-30:20');
  const fresh = scheduleSlotFor('HOURLY', '00:55', new Date('2026-12-31T00:55:00Z'), tz); // 21:55 local -> 21:55 slot
  assert.equal(fresh?.slot, '2026-12-30:21');
});

test('day start uses the tenant timezone instead of the server UTC midnight', () => {
  assert.equal(localDayStart('2026-12-30', 'America/Sao_Paulo').toISOString(), '2026-12-30T03:00:00.000Z');
  assert.equal(localDayStart('2026-12-30', 'UTC').toISOString(), '2026-12-30T00:00:00.000Z');
  assert.equal(localDayStart('2026-12-30', 'Asia/Tokyo').toISOString(), '2026-12-29T15:00:00.000Z');
});

test('outbox result is mirrored on the campaign event only for campaign messages', async () => {
  const updates: Record<string, unknown>[] = [];
  const db = { marketingCampaignEvent: { updateMany: async (args: Record<string, unknown>) => { updates.push(args); return { count: 1 }; } } } as unknown as PrismaClient;
  await syncCampaignEventStatus(db, { tenantId: 't1', dedupKey: 'birthday:2026-12-30:11999990001' }, 'SENT');
  assert.equal(updates.length, 0);
  await syncCampaignEventStatus(db, { tenantId: 't1', dedupKey: 'campaign:k1:11999998888' }, 'SENT');
  assert.deepEqual((updates[0].where as Record<string, unknown>).campaignId, 'k1');
  assert.deepEqual(updates[0].data, { status: 'SENT', detail: null });
  await syncCampaignEventStatus(db, { tenantId: 't1', dedupKey: 'campaign:k1:11999998888' }, 'FAILED', 'NOT_ON_WHATSAPP');
  assert.deepEqual(updates[1].data, { status: 'FAILED', detail: 'NOT_ON_WHATSAPP' });
});

test('schedule due rule: daily at hour:minute, hourly at the minute of every hour', () => {
  assert.equal(isScheduleDue('DAILY', '20:00', 20 * 60 + 0), true);
  assert.equal(isScheduleDue('DAILY', '20:00', 20 * 60 + 59), true);
  assert.equal(isScheduleDue('DAILY', '20:00', 19 * 60 + 59), false);
  assert.equal(isScheduleDue('HOURLY', '00:15', 9 * 60 + 15), true);
  assert.equal(isScheduleDue('HOURLY', '00:15', 9 * 60 + 14), false);
  assert.equal(isScheduleDue('CASH_CLOSE', '23:30', 23 * 60 + 5), false);
});

test('templates render optional variables and drop empty placeholders cleanly', () => {
  assert.equal(renderTemplate('Oi {{nome}}! {{cupom}} Aproveite {{beneficio}}.', { nome: 'Ana', cupom: '', beneficio: '10%' }), 'Oi Ana! Aproveite 10%.');
  assert.equal(renderTemplate('{{nome}}, cupom {{cupom}} liberado', { nome: 'Ana', cupom: 'ANIVER10' }), 'Ana, cupom ANIVER10 liberado');
  assert.equal(renderBirthdayBody(BIRTHDAY_DEFAULT_MESSAGE, { nome: 'Ana', estabelecimento: 'RM' }), 'Olá, Ana! 🎉 Hoje é um dia especial! A equipe do RM deseja um Feliz Aniversário!');
  assert.equal(renderBirthdayBody('', { nome: 'Ana', estabelecimento: 'RM' }), 'Olá, Ana! 🎉 Hoje é um dia especial! A equipe do RM deseja um Feliz Aniversário!');
});

test('addDaysToDay rolls over month and year boundaries', () => {
  assert.equal(addDaysToDay('2026-12-30', 0), '2026-12-30');
  assert.equal(addDaysToDay('2026-12-30', 3), '2027-01-02');
  assert.equal(addDaysToDay('2026-02-27', 2), '2026-03-01');
});

test('recurring campaigns schedule the next run and stop at endsAt', () => {
  const from = new Date('2026-12-30T12:00:00Z');
  const scheduled = new Date('2026-12-30T09:00:00Z');
  assert.equal(nextScheduledRun({ frequency: 'ONCE', scheduledFor: scheduled }, from), null);
  assert.equal(nextScheduledRun({ frequency: 'DAILY', scheduledFor: scheduled }, from)?.toISOString(), '2026-12-31T09:00:00.000Z');
  assert.equal(nextScheduledRun({ frequency: 'WEEKLY', scheduledFor: scheduled }, from)?.toISOString(), '2027-01-06T09:00:00.000Z');
  assert.equal(nextScheduledRun({ frequency: 'MONTHLY', scheduledFor: scheduled }, from)?.toISOString(), '2027-01-30T09:00:00.000Z');
  assert.equal(nextScheduledRun({ frequency: 'DAILY', scheduledFor: scheduled, endsAt: new Date('2026-12-30T23:59:00Z') }, from), null);
});

test('campaign audience applies order range, spend range and product filters', async () => {
  const customers = [
    { id: 'c1', name: 'Ana', phone: '11999990001', city: 'São Paulo', _count: { orders: 5 } },
    { id: 'c2', name: 'Bia', phone: '11999990002', city: 'Rio', _count: { orders: 2 } },
    { id: 'c3', name: 'Caio', phone: '11999990003', city: 'São Paulo', _count: { orders: 9 } },
  ];
  const db = {
    customer: { findMany: async () => customers },
    order: { findMany: async (args: { where: { items?: unknown; createdAt?: unknown } }) => {
      if (args.where.items) return [{ customerId: 'c1' }];
      if (args.where.createdAt) return [{ customerId: 'c1' }];
      return [{ customerId: 'c1', total: 350 }, { customerId: 'c2', total: 80 }];
    } },
  } as unknown as PrismaClient;
  const result = await campaignAudience(db, {
    tenantId: 't1', unitId: null, onlyOptedIn: true, audienceMinOrders: 3, audienceMaxOrders: 6, audienceDaysSince: 30,
    audienceMinSpent: 100, audienceMaxSpent: 500, audienceProductIds: ['p1'],
  });
  assert.deepEqual(result.map(customer => customer.id), ['c1']);
  const wide = await campaignAudience(db, { tenantId: 't1', unitId: null, onlyOptedIn: true, audienceMinOrders: 0, audienceDaysSince: null });
  assert.deepEqual(wide.map(customer => customer.id), ['c1', 'c2', 'c3']);
});

test('birthday advance days send before the date and ONCE frequency uses a single dedup key', async () => {
  const keys: string[] = [];
  const db = {
    tenant: { findUnique: async () => ({ name: 'RM Teste' }) },
    customer: { findMany: async () => [{ name: 'Ana Souza', phone: '11999990001', city: 'São Paulo', birthDate: new Date('1990-12-30T00:00:00Z') }] },
    whatsappConversation: { findMany: async () => [] },
    whatsappMessage: { create: async ({ data }: { data: { dedupKey?: string; payload?: { text?: string } } }) => { keys.push(`${data.dedupKey}|${data.payload?.text}`); return { id: 'm' }; } },
  } as unknown as PrismaClient;
  const queued = await runBirthdaySends(db, 't1', 'UTC', new Date('2026-12-28T12:00:00Z'), '2026-12-28', { advanceDays: 2, frequency: 'ONCE', timeOfDay: '00:00' });
  assert.equal(queued, 1);
  assert.match(keys[0], /^birthday:once:11999990001\|Olá, Ana!/);
});
