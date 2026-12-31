CREATE TABLE "PlugorAgentMemory" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "scopeType" TEXT NOT NULL,
  "scopeId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "ownerUserId" TEXT,
  "createdByUserId" TEXT,
  "title" TEXT,
  "content" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlugorAgentMemory_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PlugorAgentMemory_agentId_fkey"
    FOREIGN KEY ("agentId") REFERENCES "PlugorAgent" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PlugorAgentMemory_ownerUserId_fkey"
    FOREIGN KEY ("ownerUserId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PlugorAgentMemory_createdByUserId_fkey"
    FOREIGN KEY ("createdByUserId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "PlugorAgentMemory_scope_updatedAt_idx"
  ON "PlugorAgentMemory"("scopeType", "scopeId", "orgId", "agentId", "updatedAt");
