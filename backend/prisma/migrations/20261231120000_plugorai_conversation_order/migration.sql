ALTER TABLE "PlugorAgentConversation"
  ADD COLUMN "messageCount" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "PlugorAgentMessage"
  ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX "PlugorAgentMessage_conversationId_position_key"
  ON "PlugorAgentMessage"("conversationId", "position");
