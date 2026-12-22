-- AlterTable (idempotente: a coluna pode já existir em bancos sincronizados por db push)
ALTER TABLE "PrintJob" ADD COLUMN IF NOT EXISTS     "dedupKey" TEXT;


-- A receipt original is queued once per (company, key); reprints have no key. Hand-written: Prisma cannot model partial unique indexes.
-- Idempotente: o índice pode já ter sido criado fora do fluxo de migrations.
CREATE UNIQUE INDEX IF NOT EXISTS "PrintJob_tenantId_dedupKey_key" ON "PrintJob"("tenantId", "dedupKey") WHERE "dedupKey" IS NOT NULL;
