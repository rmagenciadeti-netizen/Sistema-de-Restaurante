-- Partner Open API credentials and call log (idempotent): safe to re-run when the tables already exist.
CREATE TABLE IF NOT EXISTS "ApiCredential" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyPrefix" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'LIVE',
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "unitId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "rateLimitPerMin" INTEGER NOT NULL DEFAULT 120,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ApiCredential_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "ApiRequestLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "latencyMs" INTEGER NOT NULL,
    "errorCode" TEXT,
    "requestId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApiRequestLog_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ApiCredential_keyHash_key" ON "ApiCredential"("keyHash");
CREATE INDEX IF NOT EXISTS "ApiCredential_tenantId_active_idx" ON "ApiCredential"("tenantId", "active");
CREATE INDEX IF NOT EXISTS "ApiRequestLog_credentialId_createdAt_idx" ON "ApiRequestLog"("credentialId", "createdAt");
CREATE INDEX IF NOT EXISTS "ApiRequestLog_tenantId_createdAt_idx" ON "ApiRequestLog"("tenantId", "createdAt");
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ApiRequestLog_credentialId_fkey') THEN
    ALTER TABLE "ApiRequestLog" ADD CONSTRAINT "ApiRequestLog_credentialId_fkey" FOREIGN KEY ("credentialId") REFERENCES "ApiCredential"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
