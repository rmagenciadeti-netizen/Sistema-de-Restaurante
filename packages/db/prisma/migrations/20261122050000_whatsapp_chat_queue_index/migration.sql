-- CreateIndex
CREATE INDEX "WhatsappChatMessage_tenantId_status_createdAt_idx" ON "WhatsappChatMessage"("tenantId", "status", "createdAt");
