-- Marketplace provider configuration and sealed credentials (outbound integration: iFood etc.). Additive; no existing table or column is altered.
CREATE TABLE "MarketplaceProviderConfig" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "credentialsEnc" TEXT,
    "credentialsUpdatedAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketplaceProviderConfig_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MarketplaceProviderConfig_tenantId_provider_key" ON "MarketplaceProviderConfig"("tenantId", "provider");

-- CreateIndex
CREATE INDEX "MarketplaceProviderConfig_tenantId_active_idx" ON "MarketplaceProviderConfig"("tenantId", "active");

-- AddForeignKey
ALTER TABLE "MarketplaceProviderConfig" ADD CONSTRAINT "MarketplaceProviderConfig_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;