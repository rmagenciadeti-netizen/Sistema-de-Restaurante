-- RM Comunicação 360°: campaigns, campaign events, WhatsApp report recipients and schedules,
-- plus a dedup key on the WhatsApp outbox. Idempotent: safe to re-run when objects already exist.
DO $$ BEGIN
  CREATE TYPE "MarketingCampaignStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'ACTIVE', 'PAUSED', 'ENDED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "CampaignEventStatus" AS ENUM ('QUEUED', 'SENT', 'FAILED', 'SKIPPED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE "ReportScheduleKind" AS ENUM ('HOURLY', 'CASH_CLOSE', 'DAILY', 'FINANCIAL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "MarketingCampaign" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "unitId" TEXT,
    "name" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" "MarketingCampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "audienceMinOrders" INTEGER,
    "audienceDaysSince" INTEGER,
    "onlyOptedIn" BOOLEAN NOT NULL DEFAULT true,
    "scheduledFor" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MarketingCampaign_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "MarketingCampaignEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "status" "CampaignEventStatus" NOT NULL DEFAULT 'QUEUED',
    "detail" TEXT,
    "whatsappMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MarketingCampaignEvent_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "ReportRecipient" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "unitId" TEXT,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "reports" TEXT[] NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ReportRecipient_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "ReportSchedule" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "unitId" TEXT,
    "name" TEXT NOT NULL,
    "kind" "ReportScheduleKind" NOT NULL,
    "frequency" TEXT NOT NULL DEFAULT 'DAILY',
    "weekdays" INTEGER[] NOT NULL,
    "timeOfDay" TEXT NOT NULL,
    "recipientIds" TEXT[] NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "lastResult" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ReportSchedule_pkey" PRIMARY KEY ("id")
);

-- Outbox dedup: a retry or a double-scheduled job never sends the same campaign/birthday/report twice.
ALTER TABLE "WhatsappMessage" ADD COLUMN IF NOT EXISTS "dedupKey" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "WhatsappMessage_tenantId_dedupKey_key" ON "WhatsappMessage"("tenantId", "dedupKey");

CREATE INDEX IF NOT EXISTS "MarketingCampaign_tenantId_status_idx" ON "MarketingCampaign"("tenantId", "status");
CREATE INDEX IF NOT EXISTS "MarketingCampaign_status_scheduledFor_idx" ON "MarketingCampaign"("status", "scheduledFor");
CREATE UNIQUE INDEX IF NOT EXISTS "MarketingCampaignEvent_campaignId_phone_key" ON "MarketingCampaignEvent"("campaignId", "phone");
CREATE INDEX IF NOT EXISTS "MarketingCampaignEvent_tenantId_createdAt_idx" ON "MarketingCampaignEvent"("tenantId", "createdAt");
CREATE INDEX IF NOT EXISTS "ReportRecipient_tenantId_active_idx" ON "ReportRecipient"("tenantId", "active");
CREATE INDEX IF NOT EXISTS "ReportSchedule_tenantId_active_idx" ON "ReportSchedule"("tenantId", "active");

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MarketingCampaign_tenantId_fkey') THEN
    ALTER TABLE "MarketingCampaign" ADD CONSTRAINT "MarketingCampaign_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MarketingCampaignEvent_tenantId_fkey') THEN
    ALTER TABLE "MarketingCampaignEvent" ADD CONSTRAINT "MarketingCampaignEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MarketingCampaignEvent_campaignId_fkey') THEN
    ALTER TABLE "MarketingCampaignEvent" ADD CONSTRAINT "MarketingCampaignEvent_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "MarketingCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ReportRecipient_tenantId_fkey') THEN
    ALTER TABLE "ReportRecipient" ADD CONSTRAINT "ReportRecipient_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ReportSchedule_tenantId_fkey') THEN
    ALTER TABLE "ReportSchedule" ADD CONSTRAINT "ReportSchedule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
