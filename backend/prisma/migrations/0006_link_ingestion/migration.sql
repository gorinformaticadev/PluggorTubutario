-- Conteudo lido de links e estado de sincronizacao dos documentos
ALTER TABLE "Document" ADD COLUMN "notes" TEXT;
ALTER TABLE "Document" ADD COLUMN "lastSyncedAt" DATETIME;
ALTER TABLE "Document" ADD COLUMN "syncError" TEXT;
ALTER TABLE "Document" ADD COLUMN "fetchedPages" INTEGER NOT NULL DEFAULT 0;
