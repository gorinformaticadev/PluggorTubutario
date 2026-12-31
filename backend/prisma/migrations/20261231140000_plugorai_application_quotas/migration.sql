CREATE TABLE "PlugorApplicationQuota" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "orgId" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "requestsPerMinute" INTEGER NOT NULL,
  "requestsPerDay" INTEGER NOT NULL,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "PlugorApplicationQuota_orgId_fkey"
    FOREIGN KEY ("orgId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PlugorApplicationQuota_orgId_applicationId_key"
  ON "PlugorApplicationQuota"("orgId", "applicationId");
CREATE INDEX "PlugorApplicationQuota_orgId_idx"
  ON "PlugorApplicationQuota"("orgId");
