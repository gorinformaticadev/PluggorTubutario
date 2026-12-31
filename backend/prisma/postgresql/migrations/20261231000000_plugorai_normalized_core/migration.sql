-- PlugorAi normalized storage. Existing Setting records remain untouched.
CREATE TABLE "PlugorAgent" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "knowledgeScopes" TEXT NOT NULL DEFAULT '[]',
  "allowedTools" TEXT NOT NULL DEFAULT '[]',
  "allowWebSearch" BOOLEAN NOT NULL DEFAULT false,
  "requireCitations" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlugorAgent_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "PlugorAgentGrant" (
  "id" TEXT NOT NULL,
  "principalType" TEXT NOT NULL,
  "principalId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "actions" TEXT NOT NULL DEFAULT '[]',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlugorAgentGrant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlugorAgentGrant_principalType_principalId_orgId_agentId_key" ON "PlugorAgentGrant"("principalType", "principalId", "orgId", "agentId");
CREATE INDEX "PlugorAgentGrant_orgId_agentId_idx" ON "PlugorAgentGrant"("orgId", "agentId");
ALTER TABLE "PlugorAgentGrant" ADD CONSTRAINT "PlugorAgentGrant_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "PlugorAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TABLE "PlugorApplicationCredential" (
  "id" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "secretHash" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlugorApplicationCredential_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PlugorApplicationCredential_orgId_applicationId_idx" ON "PlugorApplicationCredential"("orgId", "applicationId");
CREATE TABLE "PlugorAgentDocument" (
  "id" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlugorAgentDocument_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PlugorAgentDocument_agentId_orgId_documentId_key" ON "PlugorAgentDocument"("agentId", "orgId", "documentId");
CREATE INDEX "PlugorAgentDocument_orgId_agentId_idx" ON "PlugorAgentDocument"("orgId", "agentId");
ALTER TABLE "PlugorAgentDocument" ADD CONSTRAINT "PlugorAgentDocument_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "PlugorAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PlugorAgentDocument" ADD CONSTRAINT "PlugorAgentDocument_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
