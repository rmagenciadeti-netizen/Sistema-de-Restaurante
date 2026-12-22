-- RM Connect + RM Bancário: partner setup/homologation, DDA boletos, Open Finance connections and connection tests.
CREATE TABLE "DdaBoleto" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "unitId" TEXT,
    "provider" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "beneficiaryName" TEXT,
    "beneficiaryDocument" TEXT,
    "payerName" TEXT,
    "payerDocument" TEXT,
    "typeableLine" TEXT NOT NULL,
    "barcode" TEXT,
    "ourNumber" TEXT,
    "titleId" TEXT,
    "originalAmount" DECIMAL(12,2) NOT NULL,
    "currentAmount" DECIMAL(12,2),
    "interestAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "penaltyAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "issuedAt" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "instructions" TEXT,
    "issuerBank" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "supplierId" TEXT,
    "financialEntryId" TEXT,
    "paidAt" TIMESTAMP(3),
    "settledAmount" DECIMAL(12,2),
    "lastConsultedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DdaBoleto_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PartnerSetup" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "cnpj" TEXT,
    "legalName" TEXT,
    "tradeName" TEXT,
    "stateRegistration" TEXT,
    "address" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "contactName" TEXT,
    "unitId" TEXT,
    "storeCode" TEXT,
    "operations" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'NOT_CONFIGURED',
    "protocol" TEXT,
    "requestedAt" TIMESTAMP(3),
    "testedAt" TIMESTAMP(3),
    "externalStatus" TEXT,
    "externalProtocol" TEXT,
    "externalNote" TEXT,
    "approvedAt" TIMESTAMP(3),
    "suspendedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerSetup_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BankConnection" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "institution" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AWAITING_DIRECTORY',
    "consentId" TEXT,
    "accounts" JSONB,
    "expiresAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankConnection_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "MarketplaceProviderConfig" ADD COLUMN "lastTestAt" TIMESTAMP(3);
ALTER TABLE "MarketplaceProviderConfig" ADD COLUMN "lastTestOk" BOOLEAN;
ALTER TABLE "MarketplaceProviderConfig" ADD COLUMN "lastTestMessage" TEXT;

CREATE UNIQUE INDEX "DdaBoleto_tenantId_typeableLine_key" ON "DdaBoleto"("tenantId", "typeableLine");
CREATE INDEX "DdaBoleto_tenantId_status_dueAt_idx" ON "DdaBoleto"("tenantId", "status", "dueAt");
CREATE INDEX "DdaBoleto_tenantId_supplierId_idx" ON "DdaBoleto"("tenantId", "supplierId");
CREATE UNIQUE INDEX "PartnerSetup_tenantId_provider_key" ON "PartnerSetup"("tenantId", "provider");
CREATE INDEX "PartnerSetup_tenantId_status_idx" ON "PartnerSetup"("tenantId", "status");
CREATE UNIQUE INDEX "BankConnection_tenantId_institution_key" ON "BankConnection"("tenantId", "institution");
CREATE INDEX "BankConnection_tenantId_status_idx" ON "BankConnection"("tenantId", "status");

ALTER TABLE "DdaBoleto" ADD CONSTRAINT "DdaBoleto_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- FK do fornecedor (§11): o schema declara `supplier Supplier? @relation(fields: [supplierId], references: [id],
-- onDelete: SetNull)` — a coluna existia, mas a constraint não era criada aqui, e qualquer banco construído pela
-- cadeia (`migrate deploy`) divergia do datamodel no `migrate diff` ("[+] Added foreign key (supplierId)", exit 2).
-- Metadado puro: a coluna é opcional (SET NULL seguro) e nada de dados é alterado.
ALTER TABLE "DdaBoleto" ADD CONSTRAINT "DdaBoleto_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PartnerSetup" ADD CONSTRAINT "PartnerSetup_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BankConnection" ADD CONSTRAINT "BankConnection_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
