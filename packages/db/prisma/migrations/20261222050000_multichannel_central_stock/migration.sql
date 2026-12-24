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
  ADD COLUMN IF NOT EXISTS "origin" "ProductStockOrigin" NOT NULL DEFAULT 'OTHER',
  ADD COLUMN IF NOT EXISTS "balanceBefore" DECIMAL(12,3),
  ADD COLUMN IF NOT EXISTS "balanceAfter" DECIMAL(12,3),
  ADD COLUMN IF NOT EXISTS "orderId" TEXT,
  ADD COLUMN IF NOT EXISTS "orderCode" TEXT,
  ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;

-- Segurança do índice único: bases legadas podem conter movimentações gravadas em corrida
-- (a mesma chave idempotente registrada mais de uma vez antes de a constraint existir).
-- Preserva 100% dos dados e do histórico: mantém a movimentação mais antiga com a chave
-- original e renomeia as demais com um sufixo derivado do próprio id, sem apagar nada.
WITH ranked AS (
  SELECT
    "id",
    row_number() OVER (
      PARTITION BY "tenantId", "productId", "idempotencyKey"
      ORDER BY "createdAt" ASC, "id" ASC
    ) AS rn
  FROM "ProductStockMovement"
  WHERE "idempotencyKey" IS NOT NULL
)
UPDATE "ProductStockMovement" AS m
SET "idempotencyKey" = m."idempotencyKey" || '#' || m."id"
FROM ranked AS r
WHERE r."id" = m."id" AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS "ProductStockMovement_tenantId_productId_idempotencyKey_key"
  ON "ProductStockMovement"("tenantId", "productId", "idempotencyKey");

CREATE INDEX "ProductStockMovement_tenantId_orderId_type_idx"
  ON "ProductStockMovement"("tenantId", "orderId", "type");

CREATE INDEX "ProductStockMovement_tenantId_origin_createdAt_idx"
  ON "ProductStockMovement"("tenantId", "origin", "createdAt");
