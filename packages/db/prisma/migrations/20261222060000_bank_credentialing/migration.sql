-- Central de Credenciamento Bancário (credenciais por instituição/serviço/ambiente, seladas) e seleção de conta por operação Open Finance.
CREATE TABLE "BankProviderConfig" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "institution" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "credentialsEnc" TEXT,
    "credentialsUpdatedAt" TIMESTAMP(3),
    "lastTestAt" TIMESTAMP(3),
    "lastTestOk" BOOLEAN,
    "lastTestMessage" TEXT,
    "lastTestLatencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankProviderConfig_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BankOperationAccount" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "bankConnectionId" TEXT NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "accountLabel" TEXT,
    "agency" TEXT,
    "accountNumber" TEXT,
    "accountType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankOperationAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BankProviderConfig_tenantId_institution_service_environment_key" ON "BankProviderConfig"("tenantId", "institution", "service", "environment");

-- CreateIndex
CREATE INDEX "BankProviderConfig_tenantId_institution_idx" ON "BankProviderConfig"("tenantId", "institution");

-- CreateIndex
CREATE UNIQUE INDEX "BankOperationAccount_tenantId_operation_key" ON "BankOperationAccount"("tenantId", "operation");

-- CreateIndex
CREATE INDEX "BankOperationAccount_tenantId_bankConnectionId_idx" ON "BankOperationAccount"("tenantId", "bankConnectionId");

-- AddForeignKey
ALTER TABLE "BankProviderConfig" ADD CONSTRAINT "BankProviderConfig_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankOperationAccount" ADD CONSTRAINT "BankOperationAccount_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BankOperationAccount" ADD CONSTRAINT "BankOperationAccount_bankConnectionId_fkey" FOREIGN KEY ("bankConnectionId") REFERENCES "BankConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
