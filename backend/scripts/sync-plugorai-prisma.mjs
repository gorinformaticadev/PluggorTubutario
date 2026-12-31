import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const models = `
// PlugorAi multiagent normalized persistence.
model PlugorAgent {
  id               String   @id
  name             String
  description      String   @default("")
  enabled          Boolean  @default(true)
  knowledgeScopes  String   @default("[]")
  allowedTools     String   @default("[]")
  allowWebSearch   Boolean  @default(false)
  requireCitations Boolean  @default(true)
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt
  grants           PlugorAgentGrant[]
  documents        PlugorAgentDocument[]
  conversations    PlugorAgentConversation[]
  memories         PlugorAgentMemory[]
}

model PlugorAgentGrant {
  id            String   @id @default(cuid())
  principalType String
  principalId   String
  orgId         String
  agentId       String
  actions       String   @default("[]")
  active        Boolean  @default(true)
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  agent         PlugorAgent @relation(fields: [agentId], references: [id], onDelete: Cascade)

  @@unique([principalType, principalId, orgId, agentId])
  @@index([orgId, agentId])
}

model PlugorApplicationCredential {
  id            String   @id
  applicationId String
  orgId         String
  secretHash    String
  active        Boolean  @default(true)
  expiresAt     DateTime?
  createdAt     DateTime @default(now())

  @@index([orgId, applicationId])
}

model PlugorAgentDocument {
  id         String   @id @default(cuid())
  agentId    String
  orgId      String
  documentId String
  enabled    Boolean  @default(true)
  createdAt  DateTime @default(now())
  agent      PlugorAgent @relation(fields: [agentId], references: [id], onDelete: Cascade)
  document   Document @relation(fields: [documentId], references: [id], onDelete: Cascade)

  @@unique([agentId, orgId, documentId])
  @@index([orgId, agentId])
}
`;
const usageCounterModel = `
// Distributed per-credential request quotas.
model PlugorUsageCounter {
  scopeId       String
  windowType    String
  windowStart   DateTime
  requestCount  Int      @default(0)

  @@unique([scopeId, windowType, windowStart])
  @@index([windowStart])
}
`;
const applicationQuotaModel = `
// Per-application request policy; environment limits remain the fallback.
model PlugorApplicationQuota {
  id                String   @id @default(cuid())
  orgId             String
  applicationId     String
  requestsPerMinute Int
  requestsPerDay    Int
  updatedAt         DateTime @updatedAt
  organization      Organization @relation(fields: [orgId], references: [id], onDelete: Cascade)

  @@unique([orgId, applicationId])
  @@index([orgId])
}
`;
const conversationModels = `
// Agent conversations are isolated by authenticated principal and organization.
model PlugorAgentConversation {
  id            String   @id @default(cuid())
  principalType String
  principalId   String
  orgId         String
  agentId       String
  userId        String?
  title         String
  messageCount  Int      @default(0)
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  organization  Organization @relation(fields: [orgId], references: [id], onDelete: Cascade)
  agent         PlugorAgent @relation(fields: [agentId], references: [id], onDelete: Cascade)
  user          User? @relation(fields: [userId], references: [id], onDelete: Cascade)
  messages      PlugorAgentMessage[]

  @@index([principalType, principalId, orgId, agentId, updatedAt], map: "PlugorAgentConversation_scope_updatedAt_idx")
  @@index([userId])
}

model PlugorAgentMessage {
  id             String   @id @default(cuid())
  conversationId String
  position       Int
  role           String
  content        String
  sources        String?
  createdAt      DateTime @default(now())
  conversation   PlugorAgentConversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)

  @@unique([conversationId, position])
}

`;
const agentMemoryModel = `
// Personal and organization memories scoped to a specific agent.
model PlugorAgentMemory {
  id              String   @id @default(cuid())
  scopeType       String
  scopeId         String
  orgId           String
  agentId         String
  ownerUserId     String?
  createdByUserId String?
  title           String?
  content         String
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  organization    Organization @relation(fields: [orgId], references: [id], onDelete: Cascade)
  agent           PlugorAgent @relation(fields: [agentId], references: [id], onDelete: Cascade)
  owner           User? @relation("PlugorAgentMemoryOwner", fields: [ownerUserId], references: [id], onDelete: Cascade)
  creator         User? @relation("PlugorAgentMemoryCreator", fields: [createdByUserId], references: [id], onDelete: SetNull)

  @@index([scopeType, scopeId, orgId, agentId, updatedAt], map: "PlugorAgentMemory_scope_updatedAt_idx")
}
`;

/** Pure transform; refuses partially applied schemas instead of silently corrupting them. */
export function synchronizeSchema(source) {
  const names = ['PlugorAgent', 'PlugorAgentGrant', 'PlugorApplicationCredential', 'PlugorAgentDocument'];
  const existing = names.filter((name) => new RegExp(`\\bmodel\\s+${name}\\s*\\{`).test(source));
  if (existing.length > 0 && existing.length !== names.length) throw new Error('Partially synchronized schema');
  const documentMatch = /model Document\s*\{[\s\S]*?\n\}/.exec(source);
  if (!documentMatch) throw new Error('Document model not found');
  let output = source;
  if (!/\bplugorAgentDocuments\s+PlugorAgentDocument\[\]/.test(documentMatch[0])) {
    const replacement = documentMatch[0].replace(/\n\}$/, '\n  plugorAgentDocuments PlugorAgentDocument[]\n}');
    output = output.replace(documentMatch[0], replacement);
  }
  if (existing.length === 0) output = output.trimEnd() + '\n' + models;
  if (!/\bmodel\s+PlugorUsageCounter\s*\{/.test(output)) output = output.trimEnd() + '\n' + usageCounterModel;
  const quotaMatch = /\bmodel\s+PlugorApplicationQuota\s*\{[\s\S]*?\n\}/.exec(output);
  if (quotaMatch) {
    const requiredFields = ['id', 'orgId', 'applicationId', 'requestsPerMinute', 'requestsPerDay', 'updatedAt', 'organization'];
    if (requiredFields.some((field) => !new RegExp(`\\b${field}\\??\\s+`).test(quotaMatch[0]))) {
      throw new Error('Partially synchronized application quota schema');
    }
  } else {
    output = output.trimEnd() + '\n' + applicationQuotaModel;
  }
  const conversationNames = ['PlugorAgentConversation', 'PlugorAgentMessage'];
  const existingConversations = conversationNames.filter((name) => new RegExp(`\\bmodel\\s+${name}\\s*\\{`).test(output));
  if (existingConversations.length > 0 && existingConversations.length !== conversationNames.length) {
    throw new Error('Partially synchronized conversation schema');
  }
  if (existingConversations.length === 0) output = output.trimEnd() + '\n' + conversationModels;
  const memoryMatch = /\bmodel\s+PlugorAgentMemory\s*\{[\s\S]*?\n\}/.exec(output);
  if (memoryMatch) {
    const requiredFields = ['id', 'scopeType', 'scopeId', 'orgId', 'agentId', 'ownerUserId', 'createdByUserId', 'title', 'content', 'createdAt', 'updatedAt', 'organization', 'agent', 'owner', 'creator'];
    if (requiredFields.some((field) => !new RegExp(`\\b${field}\\??\\s+`).test(memoryMatch[0]))) {
      throw new Error('Partially synchronized agent memory schema');
    }
  } else {
    output = output.trimEnd() + '\n' + agentMemoryModel;
  }
  const relations = [
    ['User', 'plugorAgentConversations PlugorAgentConversation[]'],
    ['Organization', 'plugorAgentConversations PlugorAgentConversation[]'],
    ['PlugorAgent', 'conversations PlugorAgentConversation[]'],
    ['PlugorAgent', 'memories PlugorAgentMemory[]'],
    ['Organization', 'plugorAgentMemories PlugorAgentMemory[]'],
    ['Organization', 'plugorApplicationQuotas PlugorApplicationQuota[]'],
    ['PlugorApplicationQuota', 'organization Organization @relation(fields: [orgId], references: [id], onDelete: Cascade)'],
    ['User', 'plugorAgentMemoriesOwned PlugorAgentMemory[] @relation("PlugorAgentMemoryOwner")'],
    ['User', 'plugorAgentMemoriesCreated PlugorAgentMemory[] @relation("PlugorAgentMemoryCreator")'],
    ['PlugorAgentMemory', 'organization Organization @relation(fields: [orgId], references: [id], onDelete: Cascade)'],
    ['PlugorAgentMemory', 'agent PlugorAgent @relation(fields: [agentId], references: [id], onDelete: Cascade)'],
    ['PlugorAgentMemory', 'owner User? @relation("PlugorAgentMemoryOwner", fields: [ownerUserId], references: [id], onDelete: Cascade)'],
    ['PlugorAgentMemory', 'creator User? @relation("PlugorAgentMemoryCreator", fields: [createdByUserId], references: [id], onDelete: SetNull)'],
    ['PlugorAgentConversation', 'userId String?'],
    ['PlugorAgentConversation', 'organization Organization @relation(fields: [orgId], references: [id], onDelete: Cascade)'],
    ['PlugorAgentConversation', 'agent PlugorAgent @relation(fields: [agentId], references: [id], onDelete: Cascade)'],
    ['PlugorAgentConversation', 'user User? @relation(fields: [userId], references: [id], onDelete: Cascade)'],
  ];
  for (const [model, field] of relations) {
    const fieldName = field.split(' ')[0];
    const modelMatch = new RegExp(`model ${model}\\s*\\{[\\s\\S]*?\\n\\}`).exec(output);
    if (!modelMatch) throw new Error(`Model ${model} not found`);
    if (!new RegExp(`\\b${fieldName}\\s+`).test(modelMatch[0])) {
      output = output.replace(modelMatch[0], modelMatch[0].replace(/\n\}$/, `\n  ${field}\n}`));
    }
  }
  return output;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const apply = process.argv.includes('--apply');
  for (const relative of ['prisma/schema.prisma', 'prisma/postgresql/schema.prisma']) {
    const path = resolve(root, relative);
    const current = readFileSync(path, 'utf8');
    const next = synchronizeSchema(current);
    if (apply && next !== current) writeFileSync(path, next, 'utf8');
    console.log(`${relative}: ${next === current ? 'unchanged' : apply ? 'updated' : 'changes required (dry-run)'}`);
  }
}
