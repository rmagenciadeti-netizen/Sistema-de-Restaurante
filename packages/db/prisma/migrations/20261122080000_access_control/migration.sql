-- Access control: configurable permission groups, granular permissions, individual exceptions and the permission history. Additive only: new enum values,
-- columns and tables; no existing user, password, link, unit or record is touched. Users keep their role and get their group on first use (see lib/access).
-- CreateEnum
CREATE TYPE "PermissionUnitScope" AS ENUM ('ALL_UNITS', 'OWN_UNIT', 'SELECTED_UNITS');

-- CreateEnum
CREATE TYPE "PermissionEffect" AS ENUM ('GRANT', 'DENY');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "UserRole" ADD VALUE 'SUPERVISOR';
ALTER TYPE "UserRole" ADD VALUE 'STAFF';

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "accessVersion" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "lastAccessAt" TIMESTAMP(3),
ADD COLUMN     "permissionGroupId" TEXT;

-- CreateTable
CREATE TABLE "PermissionDefinition" (
    "key" TEXT NOT NULL,
    "moduleKey" TEXT NOT NULL,
    "featureKey" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "deprecated" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PermissionDefinition_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "PermissionGroup" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "color" TEXT,
    "icon" TEXT,
    "systemKey" TEXT,
    "baseRole" "UserRole" NOT NULL,
    "fullAccess" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "unitScope" "PermissionUnitScope" NOT NULL DEFAULT 'ALL_UNITS',
    "crossUnitRead" BOOLEAN NOT NULL DEFAULT false,
    "consolidatedReports" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 100,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PermissionGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PermissionGroupGrant" (
    "groupId" TEXT NOT NULL,
    "permissionKey" TEXT NOT NULL,
    "grantedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PermissionGroupGrant_pkey" PRIMARY KEY ("groupId","permissionKey")
);

-- CreateTable
CREATE TABLE "PermissionGroupUnit" (
    "groupId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,

    CONSTRAINT "PermissionGroupUnit_pkey" PRIMARY KEY ("groupId","unitId")
);

-- CreateTable
CREATE TABLE "UserPermissionOverride" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "permissionKey" TEXT NOT NULL,
    "effect" "PermissionEffect" NOT NULL,
    "reason" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserPermissionOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PermissionChangeLog" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "unitId" TEXT,
    "actorUserId" TEXT,
    "actorName" TEXT,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "targetName" TEXT,
    "action" TEXT NOT NULL,
    "permissionKey" TEXT,
    "field" TEXT,
    "previousValue" TEXT,
    "newValue" TEXT,
    "source" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PermissionChangeLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PermissionDefinition_moduleKey_featureKey_idx" ON "PermissionDefinition"("moduleKey", "featureKey");

-- CreateIndex
CREATE INDEX "PermissionGroup_tenantId_active_idx" ON "PermissionGroup"("tenantId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "PermissionGroup_tenantId_name_key" ON "PermissionGroup"("tenantId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "PermissionGroup_tenantId_systemKey_key" ON "PermissionGroup"("tenantId", "systemKey");

-- CreateIndex
CREATE INDEX "PermissionGroupGrant_permissionKey_idx" ON "PermissionGroupGrant"("permissionKey");

-- CreateIndex
CREATE INDEX "PermissionGroupUnit_unitId_idx" ON "PermissionGroupUnit"("unitId");

-- CreateIndex
CREATE INDEX "UserPermissionOverride_tenantId_userId_idx" ON "UserPermissionOverride"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "UserPermissionOverride_permissionKey_idx" ON "UserPermissionOverride"("permissionKey");

-- CreateIndex
CREATE UNIQUE INDEX "UserPermissionOverride_userId_permissionKey_key" ON "UserPermissionOverride"("userId", "permissionKey");

-- CreateIndex
CREATE INDEX "PermissionChangeLog_tenantId_createdAt_idx" ON "PermissionChangeLog"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "PermissionChangeLog_tenantId_targetType_targetId_createdAt_idx" ON "PermissionChangeLog"("tenantId", "targetType", "targetId", "createdAt");

-- CreateIndex
CREATE INDEX "PermissionChangeLog_tenantId_permissionKey_createdAt_idx" ON "PermissionChangeLog"("tenantId", "permissionKey", "createdAt");

-- CreateIndex
CREATE INDEX "PermissionChangeLog_actorUserId_createdAt_idx" ON "PermissionChangeLog"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "User_tenantId_permissionGroupId_idx" ON "User"("tenantId", "permissionGroupId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_permissionGroupId_fkey" FOREIGN KEY ("permissionGroupId") REFERENCES "PermissionGroup"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PermissionGroup" ADD CONSTRAINT "PermissionGroup_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PermissionGroupGrant" ADD CONSTRAINT "PermissionGroupGrant_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "PermissionGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PermissionGroupGrant" ADD CONSTRAINT "PermissionGroupGrant_permissionKey_fkey" FOREIGN KEY ("permissionKey") REFERENCES "PermissionDefinition"("key") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PermissionGroupUnit" ADD CONSTRAINT "PermissionGroupUnit_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "PermissionGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PermissionGroupUnit" ADD CONSTRAINT "PermissionGroupUnit_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "Unit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPermissionOverride" ADD CONSTRAINT "UserPermissionOverride_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPermissionOverride" ADD CONSTRAINT "UserPermissionOverride_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPermissionOverride" ADD CONSTRAINT "UserPermissionOverride_permissionKey_fkey" FOREIGN KEY ("permissionKey") REFERENCES "PermissionDefinition"("key") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PermissionChangeLog" ADD CONSTRAINT "PermissionChangeLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PermissionChangeLog" ADD CONSTRAINT "PermissionChangeLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

