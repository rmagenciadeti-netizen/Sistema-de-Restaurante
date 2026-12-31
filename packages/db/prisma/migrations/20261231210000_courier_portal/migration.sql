-- RM Entregador: link seguro individual, GPS obrigatorio, rastreamento e acompanhamento.
-- Estritamente aditiva: nao remove nem altera dados existentes.

ALTER TABLE "DeliveryJob" ADD COLUMN IF NOT EXISTS "acceptedAt" TIMESTAMP(3);
ALTER TABLE "DeliveryJob" ADD COLUMN IF NOT EXISTS "pickedUpAt" TIMESTAMP(3);
ALTER TABLE "DeliveryJob" ADD COLUMN IF NOT EXISTS "arrivedAt" TIMESTAMP(3);
ALTER TABLE "DeliveryJob" ADD COLUMN IF NOT EXISTS "failedAt" TIMESTAMP(3);
ALTER TABLE "DeliveryJob" ADD COLUMN IF NOT EXISTS "failureReason" TEXT;
ALTER TABLE "DeliveryJob" ADD COLUMN IF NOT EXISTS "trackingToken" TEXT;
ALTER TABLE "DeliveryJob" ADD COLUMN IF NOT EXISTS "courierLatitude" DOUBLE PRECISION;
ALTER TABLE "DeliveryJob" ADD COLUMN IF NOT EXISTS "courierLongitude" DOUBLE PRECISION;
ALTER TABLE "DeliveryJob" ADD COLUMN IF NOT EXISTS "courierLocationAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "DeliveryJob_trackingToken_key" ON "DeliveryJob"("trackingToken");

ALTER TABLE "Courier" ADD COLUMN IF NOT EXISTS "accessToken" TEXT;
ALTER TABLE "Courier" ADD COLUMN IF NOT EXISTS "accessTokenExpiresAt" TIMESTAMP(3);
ALTER TABLE "Courier" ADD COLUMN IF NOT EXISTS "accessActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Courier" ADD COLUMN IF NOT EXISTS "available" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Courier" ADD COLUMN IF NOT EXISTS "lastLatitude" DOUBLE PRECISION;
ALTER TABLE "Courier" ADD COLUMN IF NOT EXISTS "lastLongitude" DOUBLE PRECISION;
ALTER TABLE "Courier" ADD COLUMN IF NOT EXISTS "lastLocationAccuracy" DOUBLE PRECISION;
ALTER TABLE "Courier" ADD COLUMN IF NOT EXISTS "lastLocationAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "Courier_accessToken_key" ON "Courier"("accessToken");

CREATE TABLE IF NOT EXISTS "CourierLocation" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "courierId" TEXT NOT NULL,
    "jobId" TEXT,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracy" DOUBLE PRECISION,
    "capturedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CourierLocation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "CourierLocation_courierId_capturedAt_idx" ON "CourierLocation"("courierId", "capturedAt");
CREATE INDEX IF NOT EXISTS "CourierLocation_tenantId_jobId_capturedAt_idx" ON "CourierLocation"("tenantId", "jobId", "capturedAt");
