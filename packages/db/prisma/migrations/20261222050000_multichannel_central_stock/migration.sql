-- Escopo Mestre Multicanal + Estoque Centralizado (4 canais independentes + rastreabilidade completa de movimentações).
-- 100% aditivo e retrocompatível: preserva todos os produtos, saldos, pedidos e históricos existentes.

ALTER TYPE "ProductStockMovementType" ADD VALUE IF NOT EXISTS 'RETURN';

CREATE TYPE "ProductStockOrigin" AS ENUM (
  'DIGITAL_MENU',
  'VIRTUAL_STORE',
  'WHATSAPP_AI',
  'POS_TERMINAL',
  'MANUAL_ENTRY',
  'MANUAL_EXIT',
  'MANUAL_ADJUSTMENT',
  'CANCELLATION',
  'RETURN',
  'ORDER_EDIT',
  'OTHER'
);

ALTER TABLE "Product"
  ADD COLUMN "availableDigitalMenu" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "availableVirtualStore" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "availableWhatsappAi" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "availablePosTerminal" BOOLEAN NOT NULL DEFAULT true;

-- Retrocompatibilidade com produtos existentes que já estavam marcados como localOnly ou isComponent.
UPDATE "Product"
SET "availableVirtualStore" = false, "availableWhatsappAi" = false
WHERE "localOnly" = true OR "isComponent" = true;

ALTER TABLE "ProductStockMovement"
  ADD COLUMN "origin" "ProductStockOrigin" NOT NULL DEFAULT 'OTHER',
  ADD COLUMN "balanceBefore" DECIMAL(12,3),
  ADD COLUMN "balanceAfter" DECIMAL(12,3),
  ADD COLUMN "orderId" TEXT,
  ADD COLUMN "orderCode" TEXT,
  ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "ProductStockMovement_tenantId_productId_idempotencyKey_key"
  ON "ProductStockMovement"("tenantId", "productId", "idempotencyKey");

CREATE INDEX "ProductStockMovement_tenantId_orderId_type_idx"
  ON "ProductStockMovement"("tenantId", "orderId", "type");

CREATE INDEX "ProductStockMovement_tenantId_origin_createdAt_idx"
  ON "ProductStockMovement"("tenantId", "origin", "createdAt");
