-- RM Restaurant Evolution: site comercial, publicacao versionada de planos, checkout,
-- propostas, provedores de pagamento, marketing comercial e CRM de leads.
-- Idempotente e estritamente aditiva: nao remove nem altera dados existentes.

ALTER TABLE "SaaSPlan" ADD COLUMN IF NOT EXISTS "publishedAt" TIMESTAMP(3);
ALTER TABLE "SaaSPlan" ADD COLUMN IF NOT EXISTS "publicSlug" TEXT;
UPDATE "SaaSPlan" SET "publishedAt" = COALESCE("updatedAt", CURRENT_TIMESTAMP), "publicSlug" = "key"
WHERE "publishedAt" IS NULL AND "active" = true AND "status" = 'ACTIVE';
CREATE INDEX IF NOT EXISTS "SaaSPlan_publishedAt_idx" ON "SaaSPlan"("publishedAt");

ALTER TABLE "SaaSLead" ADD COLUMN IF NOT EXISTS "stage" TEXT NOT NULL DEFAULT 'NEW';
ALTER TABLE "SaaSLead" ADD COLUMN IF NOT EXISTS "segment" TEXT;
ALTER TABLE "SaaSLead" ADD COLUMN IF NOT EXISTS "planInterest" TEXT;
ALTER TABLE "SaaSLead" ADD COLUMN IF NOT EXISTS "source" TEXT;
ALTER TABLE "SaaSLead" ADD COLUMN IF NOT EXISTS "medium" TEXT;
ALTER TABLE "SaaSLead" ADD COLUMN IF NOT EXISTS "campaign" TEXT;
ALTER TABLE "SaaSLead" ADD COLUMN IF NOT EXISTS "landingPath" TEXT;
ALTER TABLE "SaaSLead" ADD COLUMN IF NOT EXISTS "companyDocument" TEXT;
ALTER TABLE "SaaSLead" ADD COLUMN IF NOT EXISTS "convertedAt" TIMESTAMP(3);
ALTER TABLE "SaaSLead" ADD COLUMN IF NOT EXISTS "lostReason" TEXT;
CREATE INDEX IF NOT EXISTS "SaaSLead_stage_createdAt_idx" ON "SaaSLead"("stage", "createdAt");
CREATE INDEX IF NOT EXISTS "SaaSLead_email_idx" ON "SaaSLead"("email");

ALTER TABLE "SaaSInvoice" ADD COLUMN IF NOT EXISTS "attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "SaaSInvoice" ADD COLUMN IF NOT EXISTS "lastAttemptAt" TIMESTAMP(3);
ALTER TABLE "SaaSInvoice" ADD COLUMN IF NOT EXISTS "overdueAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "SitePage" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'CUSTOM',
    "title" TEXT NOT NULL,
    "eyebrow" TEXT,
    "headline" TEXT,
    "subheadline" TEXT,
    "seoTitle" TEXT,
    "seoDescription" TEXT,
    "draftContent" JSONB NOT NULL DEFAULT '{}',
    "publishedContent" JSONB,
    "status" "CatalogStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "publishedVersion" INTEGER,
    "publishedAt" TIMESTAMP(3),
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SitePage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "SitePage_slug_key" ON "SitePage"("slug");
CREATE INDEX IF NOT EXISTS "SitePage_kind_status_idx" ON "SitePage"("kind", "status");

CREATE TABLE IF NOT EXISTS "SiteSetting" (
    "key" TEXT NOT NULL,
    "group" TEXT NOT NULL DEFAULT 'general',
    "value" JSONB NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SiteSetting_pkey" PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "SiteMedia" (
    "id" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "alt" TEXT NOT NULL DEFAULT '',
    "title" TEXT,
    "data" BYTEA NOT NULL,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SiteMedia_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SiteMedia_createdAt_idx" ON "SiteMedia"("createdAt");

CREATE TABLE IF NOT EXISTS "PlanPublication" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "publishedById" TEXT,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unpublishedAt" TIMESTAMP(3),
    CONSTRAINT "PlanPublication_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PlanPublication_planId_version_key" ON "PlanPublication"("planId", "version");
CREATE INDEX IF NOT EXISTS "PlanPublication_planId_unpublishedAt_idx" ON "PlanPublication"("planId", "unpublishedAt");
DO $$ BEGIN
  ALTER TABLE "PlanPublication" ADD CONSTRAINT "PlanPublication_planId_fkey" FOREIGN KEY ("planId") REFERENCES "SaaSPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "CommercialCheckout" (
    "id" TEXT NOT NULL,
    "protocol" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "requestHash" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
    "planId" TEXT,
    "planPublicationId" TEXT,
    "planSnapshot" JSONB NOT NULL,
    "company" JSONB NOT NULL,
    "segment" TEXT,
    "contactName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "document" TEXT NOT NULL,
    "adminName" TEXT NOT NULL,
    "adminEmail" TEXT NOT NULL,
    "adminPasswordHash" TEXT NOT NULL,
    "billingPeriod" "BillingPeriod" NOT NULL DEFAULT 'MONTHLY',
    "installFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "monthlyPrice" DECIMAL(12,2) NOT NULL,
    "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalDue" DECIMAL(12,2) NOT NULL,
    "couponCode" TEXT,
    "couponId" TEXT,
    "paymentMethod" TEXT,
    "provider" TEXT,
    "providerChargeId" TEXT,
    "acceptedTerms" BOOLEAN NOT NULL DEFAULT false,
    "acceptedTermsAt" TIMESTAMP(3),
    "termsVersion" TEXT,
    "accessToken" TEXT,
    "contractId" TEXT,
    "invoiceId" TEXT,
    "tenantId" TEXT,
    "proposalId" TEXT,
    "lastError" TEXT,
    "paidAt" TIMESTAMP(3),
    "provisionedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CommercialCheckout_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CommercialCheckout_protocol_key" ON "CommercialCheckout"("protocol");
CREATE UNIQUE INDEX IF NOT EXISTS "CommercialCheckout_idempotencyKey_key" ON "CommercialCheckout"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "CommercialCheckout_status_createdAt_idx" ON "CommercialCheckout"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "CommercialCheckout_email_idx" ON "CommercialCheckout"("email");
CREATE INDEX IF NOT EXISTS "CommercialCheckout_tenantId_idx" ON "CommercialCheckout"("tenantId");
DO $$ BEGIN
  ALTER TABLE "CommercialCheckout" ADD CONSTRAINT "CommercialCheckout_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "PaymentProviderConfig" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "environment" TEXT NOT NULL DEFAULT 'SANDBOX',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "methods" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'NOT_CONFIGURED',
    "publicKey" TEXT,
    "credentials" JSONB,
    "capabilities" JSONB NOT NULL DEFAULT '{}',
    "webhookSecretHint" TEXT,
    "lastTestAt" TIMESTAMP(3),
    "lastTestMessage" TEXT,
    "lastTestOk" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PaymentProviderConfig_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PaymentProviderConfig_provider_environment_key" ON "PaymentProviderConfig"("provider", "environment");

CREATE TABLE IF NOT EXISTS "PaymentProviderLog" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "outcome" TEXT NOT NULL DEFAULT 'OK',
    "httpStatus" INTEGER,
    "summary" TEXT,
    "error" TEXT,
    "durationMs" INTEGER,
    "configId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaymentProviderLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PaymentProviderLog_provider_createdAt_idx" ON "PaymentProviderLog"("provider", "createdAt");
DO $$ BEGIN
  ALTER TABLE "PaymentProviderLog" ADD CONSTRAINT "PaymentProviderLog_configId_fkey" FOREIGN KEY ("configId") REFERENCES "PaymentProviderConfig"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "GatewayCharge" (
    "id" TEXT NOT NULL,
    "checkoutId" TEXT,
    "invoiceId" TEXT,
    "provider" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "dueDate" TIMESTAMP(3),
    "pixPayload" TEXT,
    "pixQrCode" TEXT,
    "boletoUrl" TEXT,
    "invoiceUrl" TEXT,
    "rawResponse" JSONB,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GatewayCharge_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "GatewayCharge_provider_externalId_key" ON "GatewayCharge"("provider", "externalId");
CREATE INDEX IF NOT EXISTS "GatewayCharge_checkoutId_idx" ON "GatewayCharge"("checkoutId");
DO $$ BEGIN
  ALTER TABLE "GatewayCharge" ADD CONSTRAINT "GatewayCharge_checkoutId_fkey" FOREIGN KEY ("checkoutId") REFERENCES "CommercialCheckout"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "GatewayWebhookEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventType" TEXT,
    "payload" JSONB NOT NULL,
    "processed" BOOLEAN NOT NULL DEFAULT false,
    "processingResult" TEXT,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GatewayWebhookEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "GatewayWebhookEvent_provider_eventId_key" ON "GatewayWebhookEvent"("provider", "eventId");
CREATE INDEX IF NOT EXISTS "GatewayWebhookEvent_provider_processed_idx" ON "GatewayWebhookEvent"("provider", "processed");

CREATE TABLE IF NOT EXISTS "CommercialProposal" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "token" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "leadId" TEXT,
    "company" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "segment" TEXT,
    "planId" TEXT,
    "planVersion" INTEGER,
    "planSnapshot" JSONB NOT NULL,
    "billingPeriod" "BillingPeriod" NOT NULL DEFAULT 'MONTHLY',
    "installFee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "monthlyPrice" DECIMAL(12,2) NOT NULL,
    "discount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalFirstPayment" DECIMAL(12,2) NOT NULL,
    "couponCode" TEXT,
    "notes" TEXT,
    "validUntil" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "viewedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "checkoutId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CommercialProposal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CommercialProposal_number_key" ON "CommercialProposal"("number");
CREATE UNIQUE INDEX IF NOT EXISTS "CommercialProposal_token_key" ON "CommercialProposal"("token");
CREATE INDEX IF NOT EXISTS "CommercialProposal_status_createdAt_idx" ON "CommercialProposal"("status", "createdAt");
DO $$ BEGIN
  ALTER TABLE "CommercialProposal" ADD CONSTRAINT "CommercialProposal_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "SaaSLead"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "CommercialProposal" ADD CONSTRAINT "CommercialProposal_planId_fkey" FOREIGN KEY ("planId") REFERENCES "SaaSPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "SaaSLeadInteraction" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'NOTE',
    "description" TEXT NOT NULL,
    "fromStage" TEXT,
    "toStage" TEXT,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SaaSLeadInteraction_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SaaSLeadInteraction_leadId_createdAt_idx" ON "SaaSLeadInteraction"("leadId", "createdAt");
DO $$ BEGIN
  ALTER TABLE "SaaSLeadInteraction" ADD CONSTRAINT "SaaSLeadInteraction_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "SaaSLead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "SiteMarketingCampaign" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "objective" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "budgetMonthly" DECIMAL(12,2),
    "spent" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "segment" TEXT,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SiteMarketingCampaign_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SiteMarketingCampaign_status_startsAt_idx" ON "SiteMarketingCampaign"("status", "startsAt");

CREATE TABLE IF NOT EXISTS "SiteMarketingContent" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'POST',
    "channel" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'IDEA',
    "scheduledAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "campaignId" TEXT,
    "segment" TEXT,
    "keywords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "aiGenerated" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SiteMarketingContent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SiteMarketingContent_status_scheduledAt_idx" ON "SiteMarketingContent"("status", "scheduledAt");
DO $$ BEGIN
  ALTER TABLE "SiteMarketingContent" ADD CONSTRAINT "SiteMarketingContent_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "SiteMarketingCampaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "MarketingIntegration" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_CREDENTIALS',
    "accountId" TEXT,
    "config" JSONB NOT NULL DEFAULT '{}',
    "credentials" JSONB,
    "lastCheckAt" TIMESTAMP(3),
    "lastCheckMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MarketingIntegration_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "MarketingIntegration_provider_key" ON "MarketingIntegration"("provider");
