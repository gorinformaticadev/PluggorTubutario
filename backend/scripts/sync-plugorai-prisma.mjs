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
