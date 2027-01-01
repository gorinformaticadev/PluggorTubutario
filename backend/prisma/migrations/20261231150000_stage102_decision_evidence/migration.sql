CREATE TABLE "KnowledgeGapSignal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "scopeKey" TEXT NOT NULL,
    "questionHash" TEXT NOT NULL,
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastProposedAt" DATETIME,
    "claimToken" TEXT,
    "claimExpiresAt" DATETIME
);

CREATE UNIQUE INDEX "KnowledgeGapSignal_scopeKey_questionHash_key"
ON "KnowledgeGapSignal"("scopeKey", "questionHash");

CREATE INDEX "KnowledgeGapSignal_lastSeenAt_idx"
ON "KnowledgeGapSignal"("lastSeenAt");
