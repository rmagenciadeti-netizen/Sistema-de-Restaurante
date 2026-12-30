-- RM Comunicação 360°: sending control for the WhatsApp outbox (clear error classification, automatic retry cycle,
-- manual "ENVIAR FILA" recovery and provider-confirmed delivery). Idempotent: safe to re-run when columns exist.
ALTER TABLE "WhatsappMessage" ADD COLUMN IF NOT EXISTS "cycleAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "WhatsappMessage" ADD COLUMN IF NOT EXISTS "errorCode" TEXT;
ALTER TABLE "WhatsappMessage" ADD COLUMN IF NOT EXISTS "lastAttemptAt" TIMESTAMP(3);
ALTER TABLE "WhatsappMessage" ADD COLUMN IF NOT EXISTS "requeuedAt" TIMESTAMP(3);
ALTER TABLE "WhatsappMessage" ADD COLUMN IF NOT EXISTS "recoveredAt" TIMESTAMP(3);
ALTER TABLE "WhatsappMessage" ADD COLUMN IF NOT EXISTS "deliveredAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "WhatsappMessage_tenantId_status_nextAttemptAt_idx" ON "WhatsappMessage"("tenantId", "status", "nextAttemptAt");
CREATE INDEX IF NOT EXISTS "WhatsappMessage_tenantId_providerRef_idx" ON "WhatsappMessage"("tenantId", "providerRef");
