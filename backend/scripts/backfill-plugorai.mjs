import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';

/**
 * Run AFTER both the normalized migration and Prisma schema validation.
 * Default is read-only dry-run. Use --apply against an isolated backed-up DB.
 * Does not remove any Setting rows; safe to rerun (unique constraints).
 */
const apply = process.argv.includes('--apply');
const prisma = new PrismaClient();
const validId = (id) => typeof id === 'string' && /^[a-z][a-z0-9_-]{1,63}$/.test(id);
const actions = new Set(['chat', 'read_knowledge', 'execute_tool', 'manage']);
const decode = (value) => { try { return JSON.parse(value); } catch { return null; } };

async function main() {
  const rows = await prisma.setting.findMany({ where: { key: { startsWith: 'plugorai:' } }, select: { key: true, value: true } });
  const agents = new Map();
  agents.set('tributai', { id: 'tributai', name: 'TributAi', description: 'Assistente especializado em tributacao brasileira.', enabled: true, knowledgeScopes: ['global', 'organization'], allowedTools: ['fiscal_evidence', 'knowledge_search'], allowWebSearch: false, requireCitations: true });
  const grants = [];
  const credentials = [];
  const documents = [];
  let rejected = 0;

  for (const row of rows) {
    const value = decode(row.value);
    if (row.key.startsWith('plugorai:agent:')) {
      const id = row.key.slice('plugorai:agent:'.length);
      if (!validId(id) || !value || value.id !== id || typeof value.name !== 'string' || !Array.isArray(value.allowedTools) || !Array.isArray(value.knowledgeScopes)) { rejected++; continue; }
      agents.set(id, value);
    } else if (row.key.startsWith('plugorai:grant:')) {
      if (!value || !['user', 'application'].includes(value.principalType) || !value.principalId || !value.orgId || !validId(value.agentId) || !Array.isArray(value.actions) || !value.actions.every((a) => actions.has(a)) || typeof value.active !== 'boolean') { rejected++; continue; }
      const expected = `plugorai:grant:${value.principalType}:${value.orgId}:${value.agentId}:${value.principalId}`;
      if (row.key !== expected) { rejected++; continue; }
      grants.push(value);
    } else if (row.key.startsWith('plugorai:credential:')) {
      if (!value || row.key !== `plugorai:credential:${value.id}` || !value.applicationId || !value.orgId || !/^[a-f0-9]{32}:[a-f0-9]{64}$/.test(value.secretHash ?? '') || typeof value.active !== 'boolean') { rejected++; continue; }
      const expiry = value.expiresAt ? new Date(value.expiresAt) : null;
      if (expiry && !Number.isFinite(expiry.getTime())) { rejected++; continue; }
      credentials.push({ ...value, expiresAt: expiry });
    } else if (row.key.startsWith('plugorai:knowledge:')) {
      const match = /^plugorai:knowledge:([^:]+):([a-z][a-z0-9_-]{1,63}):([^:]+)$/.exec(row.key);
      if (!match || !['enabled', 'disabled'].includes(row.value)) { rejected++; continue; }
      documents.push({ orgId: match[1], agentId: match[2], documentId: match[3], enabled: row.value === 'enabled' });
    }
  }
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', agents: agents.size, grants: grants.length, credentials: credentials.length, documents: documents.length, rejected }));
  if (!apply) return;

  await prisma.$transaction(async (tx) => {
    for (const a of agents.values()) {
      if (!validId(a.id) || typeof a.name !== 'string' || typeof a.description !== 'string' || typeof a.enabled !== 'boolean' || typeof a.allowWebSearch !== 'boolean' || typeof a.requireCitations !== 'boolean' || !Array.isArray(a.allowedTools) || !Array.isArray(a.knowledgeScopes)) throw new Error('Invalid agent');
      await tx.$executeRaw`INSERT INTO "PlugorAgent" ("id", "name", "description", "enabled", "knowledgeScopes", "allowedTools", "allowWebSearch", "requireCitations") VALUES (${a.id}, ${a.name}, ${a.description}, ${a.enabled}, ${JSON.stringify(a.knowledgeScopes)}, ${JSON.stringify(a.allowedTools)}, ${a.allowWebSearch}, ${a.requireCitations}) ON CONFLICT ("id") DO NOTHING`;
    }
    for (const g of grants) {
      if (!agents.has(g.agentId)) { rejected++; continue; }
      await tx.$executeRaw`INSERT INTO "PlugorAgentGrant" ("id", "principalType", "principalId", "orgId", "agentId", "actions", "active") VALUES (${randomUUID()}, ${g.principalType}, ${g.principalId}, ${g.orgId}, ${g.agentId}, ${JSON.stringify(g.actions)}, ${g.active}) ON CONFLICT ("principalType", "principalId", "orgId", "agentId") DO NOTHING`;
    }
    for (const c of credentials) {
      await tx.$executeRaw`INSERT INTO "PlugorApplicationCredential" ("id", "applicationId", "orgId", "secretHash", "active", "expiresAt") VALUES (${c.id}, ${c.applicationId}, ${c.orgId}, ${c.secretHash}, ${c.active}, ${c.expiresAt}) ON CONFLICT ("id") DO NOTHING`;
    }
    for (const d of documents) {
      if (!agents.has(d.agentId)) { rejected++; continue; }
      const exists = await tx.document.findUnique({ where: { id: d.documentId }, select: { id: true, orgId: true } });
      if (!exists || (exists.orgId !== null && exists.orgId !== d.orgId)) { rejected++; continue; }
      await tx.$executeRaw`INSERT INTO "PlugorAgentDocument" ("id", "agentId", "orgId", "documentId", "enabled") VALUES (${randomUUID()}, ${d.agentId}, ${d.orgId}, ${d.documentId}, ${d.enabled}) ON CONFLICT ("agentId", "orgId", "documentId") DO NOTHING`;
    }
  });
  console.log(JSON.stringify({ applied: true, rejected }));
}

main().catch((error) => { console.error('Backfill failed:', error instanceof Error ? error.message : 'unknown error'); process.exitCode = 1; }).finally(async () => { await prisma.$disconnect(); });
