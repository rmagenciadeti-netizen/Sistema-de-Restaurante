import test from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '@prisma/client';
import { databaseConfigFailure } from './db-config-error';

const known = (code: string) => new Prisma.PrismaClientKnownRequestError('failed', { code, clientVersion: Prisma.prismaVersion.client });

test('missing migration objects answer 503 SCHEMA_PENDING with a clear instruction', () => {
  for (const code of ['P2021', 'P2022']) {
    const failure = databaseConfigFailure(known(code));
    assert.equal(failure?.status, 503);
    assert.equal(failure?.code, 'SCHEMA_PENDING');
    assert.match(failure?.message ?? '', /migrations/);
    assert.match(failure?.message ?? '', /npm run db:deploy/);
  }
});

test('unreachable database answers 503 DATABASE_UNAVAILABLE', () => {
  const fromKnown = databaseConfigFailure(known('P1001'));
  assert.equal(fromKnown?.status, 503);
  assert.equal(fromKnown?.code, 'DATABASE_UNAVAILABLE');
  const fromInit = databaseConfigFailure(new Prisma.PrismaClientInitializationError('connect failed', Prisma.prismaVersion.client, 'P1001'));
  assert.equal(fromInit?.status, 503);
  assert.equal(fromInit?.code, 'DATABASE_UNAVAILABLE');
});

test('other errors keep the generic 500 path (not a configuration failure)', () => {
  assert.equal(databaseConfigFailure(known('P2002')), null);
  assert.equal(databaseConfigFailure(new Prisma.PrismaClientInitializationError('auth failed', Prisma.prismaVersion.client, 'P1000')), null);
  assert.equal(databaseConfigFailure(new Error('boom')), null);
  assert.equal(databaseConfigFailure(null), null);
});
