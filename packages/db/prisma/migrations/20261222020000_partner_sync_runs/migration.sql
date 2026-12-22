-- Partner polling runs (KEETA Open Delivery today; reusable by any future poller). The row is BOTH the lease (a
-- single active run per tenant+provider+unit) and the history (outcome, counters, consecutive failures, backoff).
-- Additive; no existing table is altered.
CREATE TABLE "PartnerSyncRun" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "running" BOOLEAN NOT NULL DEFAULT false,
    "runningUntil" TIMESTAMP(3),
    "lastStartedAt" TIMESTAMP(3),
    "lastFinishedAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "lastError" TEXT,
    "eventsReceived" INTEGER NOT NULL DEFAULT 0,
    "ordersCreated" INTEGER NOT NULL DEFAULT 0,
    "duplicates" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "ignored" INTEGER NOT NULL DEFAULT 0,
    "acknowledged" INTEGER NOT NULL DEFAULT 0,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "totalCreated" INTEGER NOT NULL DEFAULT 0,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerSyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PartnerSyncRun_tenantId_provider_unitId_key" ON "PartnerSyncRun"("tenantId", "provider", "unitId");

-- CreateIndex
CREATE INDEX "PartnerSyncRun_tenantId_provider_idx" ON "PartnerSyncRun"("tenantId", "provider");

-- AddForeignKey
ALTER TABLE "PartnerSyncRun" ADD CONSTRAINT "PartnerSyncRun_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
