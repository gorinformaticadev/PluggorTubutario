-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN "orgId" TEXT;

-- AlterTable
ALTER TABLE "Document" ADD COLUMN "orgId" TEXT;

-- CreateTable
CREATE TABLE "Organization" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Membership" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'USER',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Membership_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "UserMemory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ownerUserId" TEXT NOT NULL,
    "originOrgId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'episodic',
    "category" TEXT,
    "title" TEXT,
    "content" TEXT NOT NULL,
    "canonicalKey" TEXT,
    "confidence" REAL NOT NULL DEFAULT 0.5,
    "importance" REAL NOT NULL DEFAULT 0.5,
    "sensitivity" TEXT NOT NULL DEFAULT 'normal',
    "status" TEXT NOT NULL DEFAULT 'active',
    "currentVersionId" TEXT,
    "sourceConversationId" TEXT,
    "validFrom" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" DATETIME,
    "expiresAt" DATETIME,
    "lastAccessedAt" DATETIME,
    "accessCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "UserMemory_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "OrganizationMemory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orgId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "title" TEXT,
    "content" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "currentVersionId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "OrganizationMemory_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MemoryVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "memoryId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "content" TEXT NOT NULL,
    "changeType" TEXT NOT NULL,
    "changeReason" TEXT,
    "actorType" TEXT NOT NULL DEFAULT 'user',
    "ownerUserId" TEXT NOT NULL,
    "previousVersionId" TEXT,
    "contentHash" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userMemoryId" TEXT,
    "organizationMemoryId" TEXT,
    CONSTRAINT "MemoryVersion_userMemoryId_fkey" FOREIGN KEY ("userMemoryId") REFERENCES "UserMemory" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MemoryVersion_organizationMemoryId_fkey" FOREIGN KEY ("organizationMemoryId") REFERENCES "OrganizationMemory" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MemorySource" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "memoryId" TEXT NOT NULL,
    "versionId" TEXT,
    "sourceType" TEXT NOT NULL,
    "conversationId" TEXT,
    "messageId" TEXT,
    "documentId" TEXT,
    "sourceLabel" TEXT,
    "quoteHash" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userMemoryId" TEXT,
    "organizationMemoryId" TEXT,
    CONSTRAINT "MemorySource_userMemoryId_fkey" FOREIGN KEY ("userMemoryId") REFERENCES "UserMemory" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MemorySource_organizationMemoryId_fkey" FOREIGN KEY ("organizationMemoryId") REFERENCES "OrganizationMemory" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MemoryEmbedding" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "memoryId" TEXT NOT NULL,
    "orgId" TEXT,
    "userId" TEXT,
    "model" TEXT NOT NULL,
    "dimensions" INTEGER NOT NULL,
    "vector" TEXT NOT NULL,
    "contentHash" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "SharedKnowledge" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orgId" TEXT,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "version" INTEGER NOT NULL DEFAULT 1,
    "currentVersionId" TEXT,
    "provenance" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "approvedByUserId" TEXT,
    "approvedAt" DATETIME,
    "publishedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    CONSTRAINT "SharedKnowledge_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "KnowledgeVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "knowledgeId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "changeType" TEXT NOT NULL,
    "changeReason" TEXT,
    "actorUserId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeVersion_knowledgeId_fkey" FOREIGN KEY ("knowledgeId") REFERENCES "SharedKnowledge" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "KnowledgeSource" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "knowledgeId" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceRef" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "KnowledgeSource_knowledgeId_fkey" FOREIGN KEY ("knowledgeId") REFERENCES "SharedKnowledge" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orgId" TEXT,
    "action" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "orgContextHash" TEXT,
    "metadata" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditEvent_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuditActorLink" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "auditEventId" TEXT NOT NULL,
    "actorUserId" TEXT,
    "actorType" TEXT NOT NULL DEFAULT 'user',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditActorLink_auditEventId_fkey" FOREIGN KEY ("auditEventId") REFERENCES "AuditEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DeletionRequest" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "subjectType" TEXT NOT NULL,
    "subjectHash" TEXT NOT NULL,
    "requesterUserId" TEXT NOT NULL,
    "orgId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" DATETIME,
    CONSTRAINT "DeletionRequest_requesterUserId_fkey" FOREIGN KEY ("requesterUserId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DeletionRequest_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DeletionTombstone" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "deletionRequestId" TEXT,
    "subjectType" TEXT NOT NULL,
    "subjectHash" TEXT NOT NULL,
    "keyVersion" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DeletionTombstone_deletionRequestId_fkey" FOREIGN KEY ("deletionRequestId") REFERENCES "DeletionRequest" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");

-- CreateIndex
CREATE INDEX "Membership_orgId_idx" ON "Membership"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "Membership_userId_orgId_key" ON "Membership"("userId", "orgId");

-- CreateIndex
CREATE INDEX "UserMemory_ownerUserId_idx" ON "UserMemory"("ownerUserId");

-- CreateIndex
CREATE INDEX "UserMemory_originOrgId_idx" ON "UserMemory"("originOrgId");

-- CreateIndex
CREATE INDEX "UserMemory_ownerUserId_kind_status_idx" ON "UserMemory"("ownerUserId", "kind", "status");

-- CreateIndex
CREATE INDEX "OrganizationMemory_orgId_idx" ON "OrganizationMemory"("orgId");

-- CreateIndex
CREATE INDEX "OrganizationMemory_orgId_status_idx" ON "OrganizationMemory"("orgId", "status");

-- CreateIndex
CREATE INDEX "MemoryVersion_memoryId_idx" ON "MemoryVersion"("memoryId");

-- CreateIndex
CREATE INDEX "MemoryVersion_userMemoryId_idx" ON "MemoryVersion"("userMemoryId");

-- CreateIndex
CREATE INDEX "MemoryVersion_organizationMemoryId_idx" ON "MemoryVersion"("organizationMemoryId");

-- CreateIndex
CREATE UNIQUE INDEX "MemoryVersion_id_memoryId_key" ON "MemoryVersion"("id", "memoryId");

-- CreateIndex
CREATE INDEX "MemorySource_memoryId_idx" ON "MemorySource"("memoryId");

-- CreateIndex
CREATE INDEX "MemorySource_userMemoryId_idx" ON "MemorySource"("userMemoryId");

-- CreateIndex
CREATE INDEX "MemorySource_organizationMemoryId_idx" ON "MemorySource"("organizationMemoryId");

-- CreateIndex
CREATE INDEX "MemoryEmbedding_memoryId_idx" ON "MemoryEmbedding"("memoryId");

-- CreateIndex
CREATE INDEX "MemoryEmbedding_orgId_userId_idx" ON "MemoryEmbedding"("orgId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "MemoryEmbedding_memoryId_model_key" ON "MemoryEmbedding"("memoryId", "model");

-- CreateIndex
CREATE INDEX "SharedKnowledge_orgId_idx" ON "SharedKnowledge"("orgId");

-- CreateIndex
CREATE INDEX "SharedKnowledge_status_idx" ON "SharedKnowledge"("status");

-- CreateIndex
CREATE INDEX "KnowledgeVersion_knowledgeId_idx" ON "KnowledgeVersion"("knowledgeId");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeVersion_knowledgeId_version_key" ON "KnowledgeVersion"("knowledgeId", "version");

-- CreateIndex
CREATE INDEX "KnowledgeSource_knowledgeId_idx" ON "KnowledgeSource"("knowledgeId");

-- CreateIndex
CREATE INDEX "AuditEvent_orgId_idx" ON "AuditEvent"("orgId");

-- CreateIndex
CREATE INDEX "AuditEvent_resourceType_resourceId_idx" ON "AuditEvent"("resourceType", "resourceId");

-- CreateIndex
CREATE INDEX "AuditEvent_createdAt_idx" ON "AuditEvent"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AuditActorLink_auditEventId_key" ON "AuditActorLink"("auditEventId");

-- CreateIndex
CREATE INDEX "AuditActorLink_actorUserId_idx" ON "AuditActorLink"("actorUserId");

-- CreateIndex
CREATE INDEX "DeletionRequest_subjectType_subjectHash_idx" ON "DeletionRequest"("subjectType", "subjectHash");

-- CreateIndex
CREATE INDEX "DeletionRequest_orgId_idx" ON "DeletionRequest"("orgId");

-- CreateIndex
CREATE INDEX "DeletionTombstone_subjectType_subjectHash_idx" ON "DeletionTombstone"("subjectType", "subjectHash");
