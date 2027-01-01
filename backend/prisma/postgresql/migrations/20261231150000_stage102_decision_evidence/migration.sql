CREATE TABLE "KnowledgeGapSignal" (
    "id" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "questionHash" TEXT NOT NULL,
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastProposedAt" TIMESTAMP(3),
    "claimToken" TEXT,
    "claimExpiresAt" TIMESTAMP(3),
    CONSTRAINT "KnowledgeGapSignal_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "KnowledgeGapSignal_scopeKey_questionHash_key"
ON "KnowledgeGapSignal"("scopeKey", "questionHash");

CREATE INDEX "KnowledgeGapSignal_lastSeenAt_idx"
ON "KnowledgeGapSignal"("lastSeenAt");
