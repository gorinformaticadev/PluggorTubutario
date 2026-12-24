ALTER TABLE "DeletionRequest" ADD COLUMN "subjectRef" TEXT;
ALTER TABLE "DeletionRequest" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "DeletionRequest" ADD COLUMN "lastError" TEXT;
ALTER TABLE "DeletionRequest" ADD COLUMN "processingStartedAt" DATETIME;
