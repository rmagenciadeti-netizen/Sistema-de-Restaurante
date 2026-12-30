-- RM Marketing Inteligente: official promotions from Produtos linked to marketing (selection, publication, frequency,
-- WhatsApp audience and campaign tracking). Idempotent: safe to re-run when objects already exist.
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "audienceCustomerIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "messagesPerDay" INTEGER;
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "sendTimes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "weekdays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "intervalMinutes" INTEGER;
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "promotionId" TEXT;
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "pausedByPromotion" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "MarketingCampaign" ADD COLUMN IF NOT EXISTS "clicks" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "MarketingPromotion" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "promotionId" TEXT NOT NULL,
    "selected" BOOLEAN NOT NULL DEFAULT false,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "frequency" TEXT NOT NULL DEFAULT 'DAILY',
    "messagesPerDay" INTEGER NOT NULL DEFAULT 1,
    "sendTimes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "weekdays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
    "intervalMinutes" INTEGER,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "templateName" TEXT,
    "body" TEXT,
    "audienceOnlyOptedIn" BOOLEAN NOT NULL DEFAULT true,
    "audienceMinOrders" INTEGER,
    "audienceMaxOrders" INTEGER,
    "audienceDaysSince" INTEGER,
    "audienceMinSpent" DECIMAL(12,2),
    "audienceMaxSpent" DECIMAL(12,2),
    "audienceProductIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "audienceCustomerIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "lastPublishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MarketingPromotion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "MarketingPromotion_tenantId_promotionId_key" ON "MarketingPromotion"("tenantId", "promotionId");
CREATE INDEX IF NOT EXISTS "MarketingPromotion_tenantId_published_idx" ON "MarketingPromotion"("tenantId", "published");
CREATE INDEX IF NOT EXISTS "MarketingCampaign_tenantId_promotionId_idx" ON "MarketingCampaign"("tenantId", "promotionId");
DO $$ BEGIN
  ALTER TABLE "MarketingPromotion" ADD CONSTRAINT "MarketingPromotion_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "MarketingPromotion" ADD CONSTRAINT "MarketingPromotion_promotionId_fkey" FOREIGN KEY ("promotionId") REFERENCES "Promotion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_promotionId_fkey" FOREIGN KEY ("promotionId") REFERENCES "Promotion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
