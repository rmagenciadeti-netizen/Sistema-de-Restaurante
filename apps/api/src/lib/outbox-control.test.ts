import test from 'node:test';
import assert from 'node:assert/strict';
import type { PrismaClient } from '@prisma/client';
import { MAX_OUTBOX_ATTEMPTS, markOutboxSent, recordOutboxFailure, requeueOutboxMessages, resumeRecoverableOutbox } from './outbox-control';

function fakeClient(rows: Record<string, any>[] = []) {
  const updates: { where: any; data: any }[] = [];
  let store = rows;
  const client = {
    whatsappMessage: {
      update: async (args: { where: any; data: any }) => { updates.push(args); const row = store.find(item => item.id === args.where.id); if (row) Object.assign(row, args.data); return row ?? { id: args.where.id, ...args.data }; },
      updateMany: async (args: { where: any; data: any }) => {
        const id = args.where.id;
        if (id?.in) {
          let count = 0;
          for (const row of store) if (id.in.includes(row.id) && (!args.where.status || row.status === args.where.status)) { Object.assign(row, args.data); count++; }
          return { count };
        }
        for (const row of store) if (!args.where.status || row.status === args.where.status) Object.assign(row, args.data);
        return { count: store.length };
      },
      findMany: async (args: { where: any }) => store.filter(row => row.tenantId === args.where.tenantId && (!args.where.status || row.status === args.where.status)),
    },
    whatsappChatMessage: { updateMany: async () => ({ count: 0 }) },
    marketingCampaignEvent: { updateMany: async () => ({ count: 0 }) },
  } as unknown as PrismaClient;
  return { client, updates, setStore: (next: Record<string, any>[]) => { store = next; }, getStore: () => store };
}

const baseMessage = { id: 'm1', tenantId: 't1', payload: {}, dedupKey: null, attempts: 0, cycleAttempts: 0, errorCode: null, error: null, recoveredAt: null };

test('temporary failures stay queued and retry automatically with controlled backoff', async () => {
  const { client, getStore } = fakeClient([{ ...baseMessage, status: 'QUEUED' }]);
  const now = new Date('2026-01-01T12:00:00Z');
  const outcome = await recordOutboxFailure(client, baseMessage, 'ETIMEDOUT', now);
  assert.equal(outcome.status, 'QUEUED');
  assert.equal(outcome.errorCode, 'TIMEOUT');
  assert.equal(outcome.attempts, 1);
  assert.equal(outcome.cycleAttempts, 1);
  assert.equal(outcome.nextAttemptAt?.toISOString(), '2026-01-01T12:00:05.000Z');
  const row = getStore()[0];
  assert.equal(row.status, 'QUEUED');
  assert.equal(row.error, 'ETIMEDOUT');
  assert.equal(row.errorCode, 'TIMEOUT');
  assert.equal(row.lastAttemptAt.toISOString(), now.toISOString());
});

test('permanent failures stop at once; invalid number and refused message are not repeated forever', async () => {
  const { client, getStore } = fakeClient([{ ...baseMessage, status: 'QUEUED' }]);
  const invalid = await recordOutboxFailure(client, baseMessage, 'not registered');
  assert.equal(invalid.status, 'FAILED');
  assert.equal(invalid.errorCode, 'INVALID_NUMBER');
  assert.equal(getStore()[0].status, 'FAILED');

  const refused = await recordOutboxFailure(client, { ...baseMessage, id: 'm2', status: 'QUEUED' }, 'rejected', new Date());
  assert.equal(refused.status, 'FAILED');
  assert.equal(refused.errorCode, 'REJECTED');
});

test('a disconnected session does not burn the retry cycle: the message waits for the connection', async () => {
  const { client, getStore } = fakeClient([{ ...baseMessage, status: 'QUEUED' }]);
  const outcome = await recordOutboxFailure(client, { ...baseMessage, cycleAttempts: 3 }, 'Connection Closed');
  assert.equal(outcome.status, 'QUEUED');
  assert.equal(outcome.errorCode, 'DISCONNECTED');
  assert.equal(outcome.cycleAttempts, 3);
  assert.equal(getStore()[0].status, 'QUEUED');
});

test('automatic retries stop at the limit and the message stays recoverable in NÃO ENVIADAS', async () => {
  const { client, getStore } = fakeClient([{ ...baseMessage, status: 'QUEUED' }]);
  const outcome = await recordOutboxFailure(client, { ...baseMessage, attempts: 4, cycleAttempts: MAX_OUTBOX_ATTEMPTS - 1 }, 'ETIMEDOUT');
  assert.equal(outcome.status, 'FAILED');
  assert.equal(outcome.errorCode, 'TIMEOUT');
  assert.equal(getStore()[0].status, 'FAILED');
  assert.equal(getStore()[0].attempts, 5);
});

test('a successful retry is marked as recovered and keeps the attempt history', async () => {
  const { client, updates } = fakeClient([]);
  const now = new Date('2026-01-01T12:05:00Z');
  await markOutboxSent(client, { ...baseMessage, attempts: 2, error: 'ETIMEDOUT', errorCode: 'TIMEOUT' }, 'wa-123', now);
  const data = updates[0].data;
  assert.equal(data.status, 'SENT');
  assert.equal(data.providerRef, 'wa-123');
  assert.equal(data.error, null);
  assert.equal(data.errorCode, null);
  assert.equal(data.recoveredAt.toISOString(), now.toISOString());
  assert.equal(data.nextAttemptAt, null);

  const fresh = fakeClient([]);
  await markOutboxSent(fresh.client, baseMessage, 'wa-124', now);
  assert.equal(fresh.updates[0].data.recoveredAt, null);
});

test('requeue keeps attempts, restarts the cycle and measures TTL from the new moment', async () => {
  const { client, getStore } = fakeClient([{ ...baseMessage, id: 'm1', status: 'FAILED', attempts: 3, cycleAttempts: 5 }]);
  const now = new Date('2026-01-01T13:00:00Z');
  const count = await requeueOutboxMessages(client, 't1', ['m1'], now);
  assert.equal(count, 1);
  const row = getStore()[0];
  assert.equal(row.status, 'QUEUED');
  assert.equal(row.attempts, 3);
  assert.equal(row.cycleAttempts, 0);
  assert.equal(row.requeuedAt.toISOString(), now.toISOString());
  assert.equal(row.nextAttemptAt, null);
});

test('when the session comes back, only failures caused by the outage are resumed', async () => {
  const { client, getStore } = fakeClient([
    { ...baseMessage, id: 'a', status: 'FAILED', errorCode: 'DISCONNECTED' },
    { ...baseMessage, id: 'b', status: 'FAILED', errorCode: 'INVALID_NUMBER' },
    { ...baseMessage, id: 'c', status: 'FAILED', errorCode: 'EXPIRED' },
    { ...baseMessage, id: 'd', status: 'FAILED', errorCode: 'REJECTED' },
  ]);
  const count = await resumeRecoverableOutbox(client, 't1', new Date('2026-01-01T14:00:00Z'));
  assert.equal(count, 2);
  const byId = Object.fromEntries(getStore().map(row => [row.id, row.status]));
  assert.deepEqual(byId, { a: 'QUEUED', b: 'FAILED', c: 'QUEUED', d: 'FAILED' });
});
