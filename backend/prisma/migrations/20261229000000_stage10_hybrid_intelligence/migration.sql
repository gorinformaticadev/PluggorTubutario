-- Stage 10: metadados de embedding por trecho e propostas de conhecimento.

ALTER TABLE "Chunk" ADD COLUMN "embeddingModel" TEXT;
ALTER TABLE "Chunk" ADD COLUMN "embeddingDim" INTEGER;

CREATE TABLE "KnowledgeProposal" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orgId" TEXT,
    "proposedByUserId" TEXT NOT NULL,
    "conversationId" TEXT,
    "origin" TEXT NOT NULL DEFAULT 'chat',
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "question" TEXT,
    "sources" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending_review',
    "reviewedByUserId" TEXT,
    "reviewedAt" DATETIME,
    "reviewNote" TEXT,
    "documentId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE INDEX "KnowledgeProposal_status_idx" ON "KnowledgeProposal"("status");
CREATE INDEX "KnowledgeProposal_orgId_idx" ON "KnowledgeProposal"("orgId");
CREATE INDEX "KnowledgeProposal_proposedByUserId_idx" ON "KnowledgeProposal"("proposedByUserId");
