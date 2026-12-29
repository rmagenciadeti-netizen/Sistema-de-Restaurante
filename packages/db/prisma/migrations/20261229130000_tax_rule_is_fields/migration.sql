-- Imposto Seletivo (IS) classification fields of the tax rule (NT 2025.002-RTC).
ALTER TABLE "TaxRule" ADD COLUMN "isCst" TEXT;
ALTER TABLE "TaxRule" ADD COLUMN "isClassTrib" TEXT;
