-- Pizza meio a meio (regra de preço por grupo de opções: soma, maior valor ou média) e endereço fiscal
-- estruturado no cliente para emissão de NF-e automática opcional.
-- 100% aditivo: enum novo + colunas com default ou anuláveis; nenhum dado existente é modificado.
-- Idempotente: em bancos que passaram por `prisma db push` (ex.: build da Render) o tipo e as colunas
-- já podem existir sem o registro em _prisma_migrations; a guarda permite reaplicar sem erro.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ModifierPricingMode') THEN
    CREATE TYPE "ModifierPricingMode" AS ENUM ('SUM', 'HIGHEST', 'AVERAGE');
  END IF;
END $$;
ALTER TABLE "ModifierGroup" ADD COLUMN IF NOT EXISTS "pricingMode" "ModifierPricingMode" NOT NULL DEFAULT 'SUM';

ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "street" TEXT;
ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "addressNumber" TEXT;
ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "complement" TEXT;
ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "district" TEXT;
ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "cityIbge" TEXT;
ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "stateRegistration" TEXT;
ALTER TABLE "Customer" ADD COLUMN IF NOT EXISTS "contributorIndicator" TEXT;
