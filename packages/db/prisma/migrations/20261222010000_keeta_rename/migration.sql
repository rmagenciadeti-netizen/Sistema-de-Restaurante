-- KEETA correction: the partner catalog previously carried the provider key `qita` (a wrong name — the marketplace
-- is KEETA, the international delivery brand of the Meituan group, with its own Open Delivery API at
-- api-docs.mykeeta.com). Registered rows keep every value: the provider key is renamed in place so setup,
-- credentials and test history survive the correction. Data-only; no table or column is altered.
--
-- When a tenant already has a `keeta` row AND an old `qita` row, the existing `keeta` row wins (it was entered
-- deliberately); the duplicate `qita` row is removed so the unique (tenantId, provider) pair stays satisfiable.
-- Credentials of the dropped row cannot be merged blindly (they are sealed per provider name), so nothing is
-- silently copied.

-- 1) Rename where no `keeta` row exists yet.
UPDATE "MarketplaceProviderConfig" AS old_qita
SET "provider" = 'keeta',
    "updatedAt" = now()
WHERE "old_qita"."provider" = 'qita'
  AND NOT EXISTS (
    SELECT 1 FROM "MarketplaceProviderConfig" AS existing_keeta
    WHERE existing_keeta."tenantId" = old_qita."tenantId"
      AND existing_keeta."provider" = 'keeta'
  );

UPDATE "PartnerSetup" AS old_qita
SET "provider" = 'keeta',
    "updatedAt" = now()
WHERE "old_qita"."provider" = 'qita'
  AND NOT EXISTS (
    SELECT 1 FROM "PartnerSetup" AS existing_keeta
    WHERE existing_keeta."tenantId" = old_qita."tenantId"
      AND existing_keeta."provider" = 'keeta'
  );

-- 2) Drop the conflicting duplicates (a deliberate `keeta` row already exists for that tenant).
DELETE FROM "MarketplaceProviderConfig" AS old_qita
WHERE "old_qita"."provider" = 'qita'
  AND EXISTS (
    SELECT 1 FROM "MarketplaceProviderConfig" AS existing_keeta
    WHERE existing_keeta."tenantId" = old_qita."tenantId"
      AND existing_keeta."provider" = 'keeta'
  );

DELETE FROM "PartnerSetup" AS old_qita
WHERE "old_qita"."provider" = 'qita'
  AND EXISTS (
    SELECT 1 FROM "PartnerSetup" AS existing_keeta
    WHERE existing_keeta."tenantId" = old_qita."tenantId"
      AND existing_keeta."provider" = 'keeta'
  );
