-- RM AI Core: administracao centralizada de inteligencia artificial (conexoes externas,
-- servidores, agentes por restaurante, memoria, conhecimento e execucoes).
-- Idempotente e estritamente aditiva: nao remove nem altera dados existentes.

CREATE TABLE IF NOT EXISTS "AiCoreConnection" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'EXTERNAL_GATEWAY',
    "endpoint" TEXT NOT NULL,
    "protocol" TEXT NOT NULL DEFAULT 'OPENAI_COMPATIBLE',
    "model" TEXT,
    "apiKeyEnc" TEXT,
    "apiKeyHint" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DISCONNECTED',
    "authStatus" TEXT NOT NULL DEFAULT 'NOT_TESTED',
    "lastContactAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastErrorAt" TIMESTAMP(3),
    "version" TEXT,
    "capabilities" JSONB NOT NULL DEFAULT '{}',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "homologatedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiCoreConnection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AiCoreConnectionEvent" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL DEFAULT true,
    "detail" TEXT,
    "latencyMs" INTEGER,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiCoreConnectionEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AiCoreServer" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'GATEWAY',
    "host" TEXT NOT NULL,
    "endpoint" TEXT,
    "status" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "version" TEXT,
    "health" JSONB NOT NULL DEFAULT '{}',
    "lastSeenAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiCoreServer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AiCoreAgent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'ESPECIALISTA',
    "module" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'WEB',
    "status" TEXT NOT NULL DEFAULT 'PROVISIONED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "systemPrompt" TEXT,
    "model" TEXT,
    "tools" JSONB NOT NULL DEFAULT '[]',
    "permissions" JSONB NOT NULL DEFAULT '[]',
    "config" JSONB NOT NULL DEFAULT '{}',
    "connectionId" TEXT,
    "homologatedAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiCoreAgent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AiCoreAgentVersion" (
    "id" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "changeType" TEXT NOT NULL DEFAULT 'PROMPT',
    "systemPrompt" TEXT,
    "model" TEXT,
    "tools" JSONB NOT NULL DEFAULT '[]',
    "permissions" JSONB NOT NULL DEFAULT '[]',
    "config" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'CANDIDATE',
    "summary" TEXT,
    "createdById" TEXT,
    "homologatedAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiCoreAgentVersion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AiCoreAgentMemory" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "agentId" TEXT NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'CONTEXT',
    "key" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "weight" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiCoreAgentMemory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AiCoreAgentRun" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "agentId" TEXT,
    "agentKey" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SUCCESS',
    "question" TEXT,
    "answer" TEXT,
    "toolsUsed" JSONB NOT NULL DEFAULT '[]',
    "provider" TEXT,
    "model" TEXT,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "latencyMs" INTEGER,
    "error" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiCoreAgentRun_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AiCoreKnowledge" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'GERAL',
    "content" TEXT NOT NULL,
    "tags" JSONB NOT NULL DEFAULT '[]',
    "version" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiCoreKnowledge_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "AiCoreProvisioning" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "modules" JSONB NOT NULL DEFAULT '[]',
    "agents" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "trigger" TEXT NOT NULL DEFAULT 'MANUAL',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "AiCoreProvisioning_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AiCoreConnection_status_idx" ON "AiCoreConnection"("status");
CREATE INDEX IF NOT EXISTS "AiCoreConnection_kind_idx" ON "AiCoreConnection"("kind");
CREATE INDEX IF NOT EXISTS "AiCoreConnectionEvent_connectionId_createdAt_idx" ON "AiCoreConnectionEvent"("connectionId", "createdAt");
CREATE INDEX IF NOT EXISTS "AiCoreServer_role_idx" ON "AiCoreServer"("role");
CREATE INDEX IF NOT EXISTS "AiCoreServer_status_idx" ON "AiCoreServer"("status");
CREATE INDEX IF NOT EXISTS "AiCoreAgent_tenantId_status_idx" ON "AiCoreAgent"("tenantId", "status");
CREATE INDEX IF NOT EXISTS "AiCoreAgent_connectionId_idx" ON "AiCoreAgent"("connectionId");
CREATE UNIQUE INDEX IF NOT EXISTS "AiCoreAgent_tenantId_key_key" ON "AiCoreAgent"("tenantId", "key");
CREATE INDEX IF NOT EXISTS "AiCoreAgentVersion_agentId_status_idx" ON "AiCoreAgentVersion"("agentId", "status");
CREATE UNIQUE INDEX IF NOT EXISTS "AiCoreAgentVersion_agentId_version_key" ON "AiCoreAgentVersion"("agentId", "version");
CREATE INDEX IF NOT EXISTS "AiCoreAgentMemory_tenantId_agentId_idx" ON "AiCoreAgentMemory"("tenantId", "agentId");
CREATE UNIQUE INDEX IF NOT EXISTS "AiCoreAgentMemory_agentId_scope_key_key" ON "AiCoreAgentMemory"("agentId", "scope", "key");
CREATE INDEX IF NOT EXISTS "AiCoreAgentRun_tenantId_createdAt_idx" ON "AiCoreAgentRun"("tenantId", "createdAt");
CREATE INDEX IF NOT EXISTS "AiCoreAgentRun_agentId_createdAt_idx" ON "AiCoreAgentRun"("agentId", "createdAt");
CREATE INDEX IF NOT EXISTS "AiCoreAgentRun_status_createdAt_idx" ON "AiCoreAgentRun"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "AiCoreKnowledge_tenantId_category_idx" ON "AiCoreKnowledge"("tenantId", "category");
CREATE INDEX IF NOT EXISTS "AiCoreProvisioning_tenantId_startedAt_idx" ON "AiCoreProvisioning"("tenantId", "startedAt");

ALTER TABLE "AiCoreConnectionEvent" ADD CONSTRAINT "AiCoreConnectionEvent_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "AiCoreConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiCoreAgent" ADD CONSTRAINT "AiCoreAgent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiCoreAgent" ADD CONSTRAINT "AiCoreAgent_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "AiCoreConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AiCoreAgentVersion" ADD CONSTRAINT "AiCoreAgentVersion_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AiCoreAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiCoreAgentMemory" ADD CONSTRAINT "AiCoreAgentMemory_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiCoreAgentMemory" ADD CONSTRAINT "AiCoreAgentMemory_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AiCoreAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiCoreAgentRun" ADD CONSTRAINT "AiCoreAgentRun_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiCoreAgentRun" ADD CONSTRAINT "AiCoreAgentRun_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "AiCoreAgent"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AiCoreKnowledge" ADD CONSTRAINT "AiCoreKnowledge_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiCoreProvisioning" ADD CONSTRAINT "AiCoreProvisioning_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
