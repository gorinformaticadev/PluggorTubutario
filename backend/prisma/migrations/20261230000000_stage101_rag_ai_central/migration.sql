-- Stage 10.1: índice lexical FTS5 por trecho e central de provedores/APIs de IA.

-- ===== ÍNDICE LEXICAL (FTS5) =====
CREATE VIRTUAL TABLE "ChunkFts" USING fts5(
    "chunkId" UNINDEXED,
    "content",
    tokenize = 'unicode61 remove_diacritics 2'
);

INSERT INTO "ChunkFts"("rowid", "chunkId", "content")
SELECT "rowid", "id", "content" FROM "Chunk";

CREATE TRIGGER "ChunkFts_ai" AFTER INSERT ON "Chunk" BEGIN
    INSERT INTO "ChunkFts"("rowid", "chunkId", "content") VALUES (new."rowid", new."id", new."content");
END;

CREATE TRIGGER "ChunkFts_ad" AFTER DELETE ON "Chunk" BEGIN
    DELETE FROM "ChunkFts" WHERE "rowid" = old."rowid";
END;

CREATE TRIGGER "ChunkFts_au" AFTER UPDATE OF "content" ON "Chunk" BEGIN
    DELETE FROM "ChunkFts" WHERE "rowid" = old."rowid";
    INSERT INTO "ChunkFts"("rowid", "chunkId", "content") VALUES (new."rowid", new."id", new."content");
END;

CREATE INDEX "Document_status_orgId_idx" ON "Document"("status", "orgId");

-- ===== CENTRAL DE IA =====
CREATE TABLE "AiProvider" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "baseUrl" TEXT,
    "apiKeyCiphertext" TEXT,
    "apiKeyLast4" TEXT,
    "keyUpdatedAt" DATETIME,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "timeoutMs" INTEGER NOT NULL DEFAULT 30000,
    "config" TEXT,
    "status" TEXT NOT NULL DEFAULT 'unknown',
    "lastCheckedAt" DATETIME,
    "lastError" TEXT,
    "monthlyTokenLimit" INTEGER,
    "monthlyCostLimit" REAL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE INDEX "AiProvider_category_idx" ON "AiProvider"("category");
CREATE INDEX "AiProvider_active_idx" ON "AiProvider"("active");

CREATE TABLE "AiModel" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "providerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'chat',
    "manual" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiModel_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "AiProvider"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AiModel_providerId_name_kind_key" ON "AiModel"("providerId", "name", "kind");
CREATE INDEX "AiModel_providerId_idx" ON "AiModel"("providerId");

CREATE TABLE "AiToolConfig" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "purpose" TEXT NOT NULL,
    "primaryProviderId" TEXT,
    "primaryModelId" TEXT,
    "fallbackProviderId" TEXT,
    "fallbackModelId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AiToolConfig_primaryProviderId_fkey" FOREIGN KEY ("primaryProviderId") REFERENCES "AiProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "AiToolConfig_primaryModelId_fkey" FOREIGN KEY ("primaryModelId") REFERENCES "AiModel"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "AiToolConfig_fallbackProviderId_fkey" FOREIGN KEY ("fallbackProviderId") REFERENCES "AiProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "AiToolConfig_fallbackModelId_fkey" FOREIGN KEY ("fallbackModelId") REFERENCES "AiModel"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AiToolConfig_purpose_key" ON "AiToolConfig"("purpose");

CREATE TABLE "AiUsageLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "providerId" TEXT,
    "providerName" TEXT,
    "providerType" TEXT,
    "purpose" TEXT NOT NULL,
    "model" TEXT,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "totalTokens" INTEGER,
    "costUsd" REAL,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "ok" BOOLEAN NOT NULL DEFAULT true,
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX "AiUsageLog_providerId_createdAt_idx" ON "AiUsageLog"("providerId", "createdAt");
CREATE INDEX "AiUsageLog_purpose_createdAt_idx" ON "AiUsageLog"("purpose", "createdAt");
CREATE INDEX "AiUsageLog_ok_createdAt_idx" ON "AiUsageLog"("ok", "createdAt");
