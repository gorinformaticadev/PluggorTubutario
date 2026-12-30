-- Stage 10.1 (PostgreSQL de homologacao): central de provedores/APIs de IA.
-- O indice lexical FTS5 e exclusivo do SQLite de producao; o RAG usa o caminho lexical legado no PostgreSQL.

CREATE INDEX "Document_status_orgId_idx" ON "Document"("status", "orgId");

CREATE TABLE "AiProvider" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "baseUrl" TEXT,
    "apiKeyCiphertext" TEXT,
    "apiKeyLast4" TEXT,
    "keyUpdatedAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "timeoutMs" INTEGER NOT NULL DEFAULT 30000,
    "config" TEXT,
    "status" TEXT NOT NULL DEFAULT 'unknown',
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "monthlyTokenLimit" INTEGER,
    "monthlyCostLimit" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AiProvider_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AiProvider_category_idx" ON "AiProvider"("category");
CREATE INDEX "AiProvider_active_idx" ON "AiProvider"("active");

CREATE TABLE "AiModel" (
    "id" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'chat',
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiModel_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AiModel_providerId_name_kind_key" ON "AiModel"("providerId", "name", "kind");
CREATE INDEX "AiModel_providerId_idx" ON "AiModel"("providerId");
ALTER TABLE "AiModel" ADD CONSTRAINT "AiModel_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "AiProvider"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "AiToolConfig" (
    "id" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "primaryProviderId" TEXT,
    "primaryModelId" TEXT,
    "fallbackProviderId" TEXT,
    "fallbackModelId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AiToolConfig_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AiToolConfig_purpose_key" ON "AiToolConfig"("purpose");
ALTER TABLE "AiToolConfig" ADD CONSTRAINT "AiToolConfig_primaryProviderId_fkey" FOREIGN KEY ("primaryProviderId") REFERENCES "AiProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AiToolConfig" ADD CONSTRAINT "AiToolConfig_primaryModelId_fkey" FOREIGN KEY ("primaryModelId") REFERENCES "AiModel"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AiToolConfig" ADD CONSTRAINT "AiToolConfig_fallbackProviderId_fkey" FOREIGN KEY ("fallbackProviderId") REFERENCES "AiProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AiToolConfig" ADD CONSTRAINT "AiToolConfig_fallbackModelId_fkey" FOREIGN KEY ("fallbackModelId") REFERENCES "AiModel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "AiUsageLog" (
    "id" TEXT NOT NULL,
    "providerId" TEXT,
    "providerName" TEXT,
    "providerType" TEXT,
    "purpose" TEXT NOT NULL,
    "model" TEXT,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "totalTokens" INTEGER,
    "costUsd" DOUBLE PRECISION,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "ok" BOOLEAN NOT NULL DEFAULT true,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiUsageLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AiUsageLog_providerId_createdAt_idx" ON "AiUsageLog"("providerId", "createdAt");
CREATE INDEX "AiUsageLog_purpose_createdAt_idx" ON "AiUsageLog"("purpose", "createdAt");
CREATE INDEX "AiUsageLog_ok_createdAt_idx" ON "AiUsageLog"("ok", "createdAt");
