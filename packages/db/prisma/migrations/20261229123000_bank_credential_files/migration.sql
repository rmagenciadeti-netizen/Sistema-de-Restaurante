-- Arquivos de credenciamento bancário (certificados A1 .pfx/.p12) selados por empresa/serviço/ambiente/campo.
CREATE TABLE "BankCredentialFile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "institution" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "fieldKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "extension" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "contentEnc" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "validFrom" TIMESTAMP(3),
    "validTo" TIMESTAMP(3),
    "holder" TEXT,
    "issuer" TEXT,
    "serial" TEXT,
    "cnpj" TEXT,
    "icpBrasil" BOOLEAN NOT NULL DEFAULT false,
    "keyMatches" BOOLEAN NOT NULL DEFAULT false,
    "warnings" JSONB,
    "uploadedBy" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BankCredentialFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BankCredentialFile_tenantId_institution_service_environment_key" ON "BankCredentialFile"("tenantId", "institution", "service", "environment", "fieldKey");

-- CreateIndex
CREATE INDEX "BankCredentialFile_tenantId_institution_idx" ON "BankCredentialFile"("tenantId", "institution");

-- AddForeignKey
ALTER TABLE "BankCredentialFile" ADD CONSTRAINT "BankCredentialFile_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
