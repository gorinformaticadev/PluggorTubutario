CREATE TABLE "PlugorAgentConversation" (
  "id" TEXT NOT NULL,
  "principalType" TEXT NOT NULL,
  "principalId" TEXT NOT NULL,
  "orgId" TEXT NOT NULL,
  "agentId" TEXT NOT NULL,
  "userId" TEXT,
  "title" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlugorAgentConversation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlugorAgentConversation_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PlugorAgentConversation_agentId_fkey"
    FOREIGN KEY ("agentId") REFERENCES "PlugorAgent"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PlugorAgentConversation_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "PlugorAgentConversation_scope_updatedAt_idx"
  ON "PlugorAgentConversation"("principalType", "principalId", "orgId", "agentId", "updatedAt");

CREATE TABLE "PlugorAgentMessage" (
  "id" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "sources" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlugorAgentMessage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlugorAgentMessage_conversationId_fkey"
    FOREIGN KEY ("conversationId") REFERENCES "PlugorAgentConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "PlugorAgentMessage_conversationId_createdAt_idx"
  ON "PlugorAgentMessage"("conversationId", "createdAt");

CREATE INDEX "PlugorAgentConversation_userId_idx"
  ON "PlugorAgentConversation"("userId");
