-- Company registry, commercial conditions, contracts and electronic signature (RM Painel Admin). Additive only: new enums and tables, no existing data is touched.
-- CreateEnum
CREATE TYPE "ContractTemplateStatus" AS ENUM ('DRAFT', 'APPROVED');

-- CreateEnum
CREATE TYPE "ContractKind" AS ENUM ('CONTRACT', 'ADDENDUM');

-- CreateEnum
CREATE TYPE "ContractStatus" AS ENUM ('DRAFT', 'AWAITING_SIGNATURE', 'SIGNED', 'REFUSED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ContractSignatureStatus" AS ENUM ('PENDING', 'SIGNED', 'REFUSED', 'EXPIRED', 'CANCELLED');

-- CreateTable
CREATE TABLE "TenantProfile" (
    "tenantId" TEXT NOT NULL,
    "stateRegistration" TEXT,
    "municipalRegistration" TEXT,
    "legalNature" TEXT,
    "companySize" TEXT,
    "openedAt" DATE,
    "registrationStatus" TEXT,
    "registrationStatusAt" DATE,
    "mainCnaeCode" TEXT,
    "mainCnaeDescription" TEXT,
    "secondaryCnaes" JSONB NOT NULL DEFAULT '[]',
    "complement" TEXT,
    "country" TEXT NOT NULL DEFAULT 'Brasil',
    "legalRepName" TEXT,
    "legalRepCpfSealed" TEXT,
    "legalRepRgSealed" TEXT,
    "legalRepRole" TEXT,
    "legalRepEmail" TEXT,
    "legalRepPhone" TEXT,
    "legalRepWhatsapp" TEXT,
    "financeName" TEXT,
    "financeEmail" TEXT,
    "financePhone" TEXT,
    "financeWhatsapp" TEXT,
    "cnpjCheckedAt" TIMESTAMP(3),
    "cnpjSource" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantProfile_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "TenantCommercialTerms" (
    "tenantId" TEXT NOT NULL,
    "setupDiscount" DECIMAL(12,2),
    "setupPaymentDate" DATE,
    "firstMonthlyAmount" DECIMAL(12,2),
    "firstMonthlyDueDate" DATE,
    "dueDay" INTEGER,
    "billingStartsAt" DATE,
    "paymentMethod" TEXT,
    "contractStartsAt" DATE,
    "indeterminateTerm" BOOLEAN NOT NULL DEFAULT true,
    "termMonths" INTEGER,
    "autoRenew" BOOLEAN NOT NULL DEFAULT true,
    "hasLoyalty" BOOLEAN NOT NULL DEFAULT false,
    "loyaltyMonths" INTEGER,
    "loyaltyStartsAt" DATE,
    "loyaltyEndsAt" DATE,
    "loyaltyPenaltyPercent" DECIMAL(5,2) NOT NULL DEFAULT 30,
    "notes" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TenantCommercialTerms_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "ContractTemplate" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "clauses" JSONB NOT NULL,
    "settings" JSONB NOT NULL,
    "status" "ContractTemplateStatus" NOT NULL DEFAULT 'DRAFT',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNotes" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Contract" (
    "id" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "number" TEXT NOT NULL,
    "kind" "ContractKind" NOT NULL DEFAULT 'CONTRACT',
    "tenantId" TEXT NOT NULL,
    "parentId" TEXT,
    "status" "ContractStatus" NOT NULL DEFAULT 'DRAFT',
    "title" TEXT NOT NULL,
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "terms" JSONB NOT NULL,
    "clientName" TEXT NOT NULL,
    "clientCnpj" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3),
    "signedAt" TIMESTAMP(3),
    "startsAt" DATE,
    "endsAt" DATE,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractVersion" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "pdf" BYTEA NOT NULL,
    "pdfHash" TEXT NOT NULL,
    "pdfSize" INTEGER NOT NULL,
    "templateVersion" INTEGER,
    "reason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractSignature" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "status" "ContractSignatureStatus" NOT NULL DEFAULT 'PENDING',
    "tokenHash" TEXT NOT NULL,
    "tokenSealed" TEXT NOT NULL,
    "signerName" TEXT NOT NULL,
    "signerEmail" TEXT NOT NULL,
    "signerCpfMasked" TEXT,
    "message" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "lastSentAt" TIMESTAMP(3),
    "sendCount" INTEGER NOT NULL DEFAULT 0,
    "lastSendError" TEXT,
    "viewedAt" TIMESTAMP(3),
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "otpHash" TEXT,
    "otpExpiresAt" TIMESTAMP(3),
    "otpSentAt" TIMESTAMP(3),
    "otpAttempts" INTEGER NOT NULL DEFAULT 0,
    "otpSendCount" INTEGER NOT NULL DEFAULT 0,
    "otpWindowStartedAt" TIMESTAMP(3),
    "signedAt" TIMESTAMP(3),
    "signerIp" TEXT,
    "signerUserAgent" TEXT,
    "evidence" JSONB,
    "signatureHash" TEXT,
    "evidenceSeal" TEXT,
    "signedPdf" BYTEA,
    "signedPdfHash" TEXT,
    "refusedAt" TIMESTAMP(3),
    "refusalReason" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractSignature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractEvent" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "signatureId" TEXT,
    "type" TEXT NOT NULL,
    "actorType" TEXT NOT NULL,
    "actorUserId" TEXT,
    "actorLabel" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ContractTemplate_key_key" ON "ContractTemplate"("key");

-- CreateIndex
CREATE UNIQUE INDEX "Contract_seq_key" ON "Contract"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "Contract_number_key" ON "Contract"("number");

-- CreateIndex
CREATE INDEX "Contract_tenantId_createdAt_idx" ON "Contract"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "Contract_status_createdAt_idx" ON "Contract"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Contract_kind_createdAt_idx" ON "Contract"("kind", "createdAt");

-- CreateIndex
CREATE INDEX "Contract_parentId_idx" ON "Contract"("parentId");

-- CreateIndex
CREATE UNIQUE INDEX "ContractVersion_contractId_version_key" ON "ContractVersion"("contractId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ContractSignature_tokenHash_key" ON "ContractSignature"("tokenHash");

-- CreateIndex
CREATE INDEX "ContractSignature_contractId_status_idx" ON "ContractSignature"("contractId", "status");

-- CreateIndex
CREATE INDEX "ContractSignature_status_expiresAt_idx" ON "ContractSignature"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "ContractEvent_contractId_createdAt_idx" ON "ContractEvent"("contractId", "createdAt");

-- CreateIndex
CREATE INDEX "ContractEvent_type_createdAt_idx" ON "ContractEvent"("type", "createdAt");

-- AddForeignKey
ALTER TABLE "TenantProfile" ADD CONSTRAINT "TenantProfile_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TenantCommercialTerms" ADD CONSTRAINT "TenantCommercialTerms_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Contract"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractVersion" ADD CONSTRAINT "ContractVersion_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractSignature" ADD CONSTRAINT "ContractSignature_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractSignature" ADD CONSTRAINT "ContractSignature_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "ContractVersion"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractEvent" ADD CONSTRAINT "ContractEvent_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

