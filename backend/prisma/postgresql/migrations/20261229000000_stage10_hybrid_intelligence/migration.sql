-- Stage 10: metadados de embedding por trecho e propostas de conhecimento.

ALTER TABLE "Chunk" ADD COLUMN "embeddingModel" TEXT;
ALTER TABLE "Chunk" ADD COLUMN "embeddingDim" INTEGER;

CREATE TABLE "KnowledgeProposal" (
    "id" TEXT NOT NULL,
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
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "documentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE INDEX "KnowledgeProposal_status_idx" ON "KnowledgeProposal"("status");
CREATE INDEX "KnowledgeProposal_orgId_idx" ON "KnowledgeProposal"("orgId");
CREATE INDEX "KnowledgeProposal_proposedByUserId_idx" ON "KnowledgeProposal"("proposedByUserId");
