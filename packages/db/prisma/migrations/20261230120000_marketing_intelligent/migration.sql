-- RM Marketing Inteligente: recurrence, extended audience filters and the message template library.
-- Idempotent: safe to re-run when objects already exist.
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "audienceMaxOrders" INTEGER;
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "audienceMinSpent" DECIMAL(12,2);
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "audienceMaxSpent" DECIMAL(12,2);
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "audienceProductIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "frequency" TEXT NOT NULL DEFAULT 'ONCE';
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "endsAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "MarketingTemplate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'GERAL',
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MarketingTemplate_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "MarketingTemplate_tenantId_name_key" ON "MarketingTemplate"("tenantId", "name");
CREATE INDEX IF NOT EXISTS "MarketingTemplate_tenantId_idx" ON "MarketingTemplate"("tenantId");
DO $$ BEGIN
  ALTER TABLE "MarketingTemplate" ADD CONSTRAINT "MarketingTemplate_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
