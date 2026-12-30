import { Prisma } from '@prisma/client';

export type DatabaseConfigFailure = { status: number; code: string; message: string };

const SCHEMA_PENDING: DatabaseConfigFailure = {
  status: 503,
  code: 'SCHEMA_PENDING',
  message: 'O banco de dados ainda não recebeu as migrations mais recentes. Rode as migrations (npm run db:deploy) e tente novamente.',
};

const DATABASE_UNAVAILABLE: DatabaseConfigFailure = {
  status: 503,
  code: 'DATABASE_UNAVAILABLE',
  message: 'Banco de dados indisponível no momento. Tente novamente em instantes.',
};

// Missing table/column (migrations not applied) and an unreachable database are configuration problems:
// answer with a clear 503 instead of a generic 500. The caller still logs the original error.
export function databaseConfigFailure(error: unknown): DatabaseConfigFailure | null {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2021' || error.code === 'P2022') return SCHEMA_PENDING;
    if (error.code === 'P1001' || error.code === 'P1002') return DATABASE_UNAVAILABLE;
  }
  if (error instanceof Prisma.PrismaClientInitializationError) {
    if (error.errorCode === 'P1001' || error.errorCode === 'P1002') return DATABASE_UNAVAILABLE;
  }
  return null;
}
