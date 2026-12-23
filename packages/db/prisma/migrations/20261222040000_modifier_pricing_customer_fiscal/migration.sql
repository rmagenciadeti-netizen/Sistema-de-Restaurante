-- Pizza meio a meio (regra de preço por grupo de opções: soma, maior valor ou média) e endereço fiscal
-- estruturado no cliente para emissão de NF-e automática opcional.
-- 100% aditivo: enum novo + colunas com default ou anuláveis; nenhum dado existente é modificado.
CREATE TYPE "ModifierPricingMode" AS ENUM ('SUM', 'HIGHEST', 'AVERAGE');
ALTER TABLE "ModifierGroup" ADD COLUMN "pricingMode" "ModifierPricingMode" NOT NULL DEFAULT 'SUM';

ALTER TABLE "Customer" ADD COLUMN "street" TEXT;
ALTER TABLE "Customer" ADD COLUMN "addressNumber" TEXT;
ALTER TABLE "Customer" ADD COLUMN "complement" TEXT;
ALTER TABLE "Customer" ADD COLUMN "district" TEXT;
ALTER TABLE "Customer" ADD COLUMN "cityIbge" TEXT;
ALTER TABLE "Customer" ADD COLUMN "stateRegistration" TEXT;
ALTER TABLE "Customer" ADD COLUMN "contributorIndicator" TEXT;
