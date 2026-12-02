-- AlterTable
ALTER TABLE "WhatsappChatMessage" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "error" TEXT,
ADD COLUMN     "processedAt" TIMESTAMP(3),
ADD COLUMN     "status" TEXT;

-- AlterTable
ALTER TABLE "WhatsappMessage" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "nextAttemptAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "WhatsappSession" ADD COLUMN     "lastEventAt" TIMESTAMP(3),
ADD COLUMN     "lastInboundAt" TIMESTAMP(3),
ADD COLUMN     "lastOutboundAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "WhatsappChatMessage_tenantId_externalId_idx" ON "WhatsappChatMessage"("tenantId", "externalId");

-- Customer messages that existed before the robot started tracking what it handled were already dealt with (or are too old to answer): never re-answer them.
UPDATE "WhatsappChatMessage" SET "processedAt" = "createdAt" WHERE "direction" = 'IN' AND "processedAt" IS NULL;
