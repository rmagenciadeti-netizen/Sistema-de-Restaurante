-- Arquivos de credenciamento bancário (certificados A1 .pfx/.p12) selados por empresa/serviço/ambiente/campo.
-- Migration idempotente: reconcilia o estado real do banco sem excluir tabela, colunas ou dados.
CREATE TABLE IF NOT EXISTS "BankCredentialFile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "institution" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "fieldKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "extension" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "contentEnc" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "validFrom" TIMESTAMP(3),
    "validTo" TIMESTAMP(3),
    "holder" TEXT,
    "issuer" TEXT,
    "serial" TEXT,
    "cnpj" TEXT,
    "icpBrasil" BOOLEAN NOT NULL DEFAULT false,
    "keyMatches" BOOLEAN NOT NULL DEFAULT false,
    "warnings" JSONB,
    "uploadedBy" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankCredentialFile_pkey" PRIMARY KEY ("id")
);

-- Completa somente colunas ausentes quando a tabela já existia parcialmente.
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "id" TEXT NOT NULL;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "tenantId" TEXT NOT NULL;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "institution" TEXT NOT NULL;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "service" TEXT NOT NULL;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "environment" TEXT NOT NULL;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "fieldKey" TEXT NOT NULL;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "fileName" TEXT NOT NULL;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "extension" TEXT NOT NULL;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "mimeType" TEXT NOT NULL;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "sizeBytes" INTEGER NOT NULL;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "sha256" TEXT NOT NULL;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "contentEnc" TEXT NOT NULL;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "validFrom" TIMESTAMP(3);
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "validTo" TIMESTAMP(3);
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "holder" TEXT;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "issuer" TEXT;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "serial" TEXT;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "cnpj" TEXT;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "icpBrasil" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "keyMatches" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "warnings" JSONB;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "uploadedBy" TEXT;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "BankCredentialFile" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class t ON t.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = current_schema()
      AND t.relname = 'BankCredentialFile'
      AND con.contype = 'p'
  ) THEN
    ALTER TABLE "BankCredentialFile" ADD CONSTRAINT "BankCredentialFile_pkey" PRIMARY KEY ("id");
  END IF;
END $$;

-- Renomeia o índice único equivalente (ex.: nome truncado criado pela primeira versão) para o nome esperado pelo Prisma.
DO $$
DECLARE
  equivalent text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = current_schema()
      AND tablename = 'BankCredentialFile'
      AND indexname = 'BankCredentialFile_tenantId_institution_service_environment_key'
  ) THEN
    SELECT c.relname INTO equivalent
    FROM pg_index x
    JOIN pg_class c ON c.oid = x.indexrelid
    JOIN pg_class t ON t.oid = x.indrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = current_schema()
      AND t.relname = 'BankCredentialFile'
      AND x.indisunique
      AND x.indpred IS NULL
      AND (
        SELECT array_agg(a.attname::text ORDER BY k.ord)
        FROM unnest(x.indkey::smallint[]) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.attnum
      ) = ARRAY['tenantId', 'institution', 'service', 'environment', 'fieldKey']
    ORDER BY c.relname
    LIMIT 1;
    IF equivalent IS NOT NULL THEN
      EXECUTE format('ALTER INDEX %I RENAME TO %I', equivalent, 'BankCredentialFile_tenantId_institution_service_environment_key');
    END IF;
  END IF;
END $$;

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "BankCredentialFile_tenantId_institution_service_environment_key" ON "BankCredentialFile"("tenantId", "institution", "service", "environment", "fieldKey");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BankCredentialFile_tenantId_institution_idx" ON "BankCredentialFile"("tenantId", "institution");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class t ON t.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = current_schema()
      AND t.relname = 'BankCredentialFile'
      AND con.contype = 'f'
      AND con.conname = 'BankCredentialFile_tenantId_fkey'
  ) THEN
    ALTER TABLE "BankCredentialFile" ADD CONSTRAINT "BankCredentialFile_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
