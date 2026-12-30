-- Unit type and franchise terms (idempotent): HEADQUARTERS, BRANCH or FRANCHISE; royalty percent applies to franchise units.
ALTER TABLE "Unit" ADD COLUMN IF NOT EXISTS "franchiseeName" TEXT;
ALTER TABLE "Unit" ADD COLUMN IF NOT EXISTS "kind" TEXT NOT NULL DEFAULT 'BRANCH';
ALTER TABLE "Unit" ADD COLUMN IF NOT EXISTS "royaltyPercent" DECIMAL(5,2);
