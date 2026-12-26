-- Lease token for deletion processing ownership
ALTER TABLE "DeletionRequest" ADD COLUMN "processingToken" TEXT;

-- Deduplicate any existing tombstones per deletionRequestId before enforcing uniqueness
DELETE FROM "DeletionTombstone"
WHERE "deletionRequestId" IS NOT NULL
  AND rowid NOT IN (
    SELECT MIN(rowid) FROM "DeletionTombstone"
    WHERE "deletionRequestId" IS NOT NULL
    GROUP BY "deletionRequestId"
  );

-- One tombstone per deletion request (SQLite allows multiple NULLs)
CREATE UNIQUE INDEX "DeletionTombstone_deletionRequestId_key" ON "DeletionTombstone"("deletionRequestId");
