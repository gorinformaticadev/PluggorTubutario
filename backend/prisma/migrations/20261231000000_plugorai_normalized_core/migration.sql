-- PlugorAi normalized storage. Existing Setting records are not removed here.
-- Data backfill and Prisma schema integration must precede switching repository reads.
CREATE TABLE "PlugorAgent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "knowledgeScopes" TEXT NOT NULL DEFAULT '[]',
  "allowedTools" TEXT NOT NULL DEFAULT '[]',
  "allowWebSearch" BOOLEAN NOT NULL DEFAULT false,
  "requireCitations" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "PlugorAgentGrant" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "principalType" TEXT NOT NULL,
  "principalId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "actions" TEXT NOT NULL DEFAULT '[]',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlugorAgentGrant_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "PlugorAgent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PlugorAgentGrant_principalType_principalId_orgId_agentId_key" ON "PlugorAgentGrant"("principalType", "principalId", "orgId", "agentId");
CREATE INDEX "PlugorAgentGrant_orgId_agentId_idx" ON "PlugorAgentGrant"("orgId", "agentId");
CREATE TABLE "PlugorApplicationCredential" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "applicationId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "secretHash" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "expiresAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PlugorApplicationCredential_orgId_applicationId_idx" ON "PlugorApplicationCredential"("orgId", "applicationId");
CREATE TABLE "PlugorAgentDocument" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "agentId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlugorAgentDocument_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "PlugorAgent" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PlugorAgentDocument_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "PlugorAgentDocument_agentId_orgId_documentId_key" ON "PlugorAgentDocument"("agentId", "orgId", "documentId");
CREATE INDEX "PlugorAgentDocument_orgId_agentId_idx" ON "PlugorAgentDocument"("orgId", "agentId");
