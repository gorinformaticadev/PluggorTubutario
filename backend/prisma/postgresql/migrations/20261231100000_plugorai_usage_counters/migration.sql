CREATE TABLE "PlugorUsageCounter" (
  "scopeId" TEXT NOT NULL,
  "windowType" TEXT NOT NULL,
  "windowStart" TIMESTAMP(3) NOT NULL,
  "requestCount" INTEGER NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX "PlugorUsageCounter_scopeId_windowType_windowStart_key"
  ON "PlugorUsageCounter"("scopeId", "windowType", "windowStart");
CREATE INDEX "PlugorUsageCounter_windowStart_idx"
  ON "PlugorUsageCounter"("windowStart");
