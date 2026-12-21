-- Homologação de módulos e produtos: the master-admin gate between implemented code and a sellable module.
-- One flow per module key (reanalysis reuses the row); the events table is the append-only audit trail.
CREATE TYPE "ModuleHomologationStatus" AS ENUM ('IN_DEVELOPMENT', 'AWAITING_HOMOLOGATION', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'PUBLISHED', 'SUSPENDED');

CREATE TABLE "ModuleHomologation" (
    "id" TEXT NOT NULL,
    "moduleKey" TEXT NOT NULL,
    "application" TEXT NOT NULL DEFAULT 'RM Restaurant',
    "version" TEXT,
    "description" TEXT,
    "features" JSONB,
    "apis" JSONB,
    "permissions" JSONB,
    "tests" JSONB,
    "technicalStatus" TEXT,
    "documentation" TEXT,
    "status" "ModuleHomologationStatus" NOT NULL DEFAULT 'AWAITING_HOMOLOGATION',
    "requestedById" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "justification" TEXT,
    "publishedAt" TIMESTAMP(3),
    "suspendedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModuleHomologation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ModuleHomologationEvent" (
    "id" TEXT NOT NULL,
    "homologationId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "actorUserId" TEXT,
    "actorLabel" TEXT,
    "note" TEXT,
    "fromStatus" "ModuleHomologationStatus",
    "toStatus" "ModuleHomologationStatus",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ModuleHomologationEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ModuleHomologation_moduleKey_key" ON "ModuleHomologation"("moduleKey");
CREATE INDEX "ModuleHomologation_status_requestedAt_idx" ON "ModuleHomologation"("status", "requestedAt");
CREATE INDEX "ModuleHomologationEvent_homologationId_createdAt_idx" ON "ModuleHomologationEvent"("homologationId", "createdAt");

ALTER TABLE "ModuleHomologationEvent" ADD CONSTRAINT "ModuleHomologationEvent_homologationId_fkey" FOREIGN KEY ("homologationId") REFERENCES "ModuleHomologation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
