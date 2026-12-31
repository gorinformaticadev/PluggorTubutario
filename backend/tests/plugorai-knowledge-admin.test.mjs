import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentKnowledgeAdminController } from '../dist/agents/agent-knowledge-admin.controller.js';

test('knowledge revocation rejects non-admin membership', async () => {
  const prisma = {
    user: { findUnique: async () => ({ role: 'USER', active: true }) },
    membership: { findFirst: async () => null },
  };
  const controller = new AgentKnowledgeAdminController(prisma);
  await assert.rejects(() => controller.revoke('tributai', { orgId: 'org1', documentId: 'doc1' }, { user: { id: 'u1' } }), (err) => err.status === 403);
});

test('knowledge revocation allows platform admins for active organizations', async () => {
  let revoked;
  const prisma = {
    user: { findUnique: async () => ({ role: 'SUPER_ADMIN', active: true }) },
    organization: { findUnique: async () => ({ status: 'active' }) },
    setting: { findUnique: async () => null, upsert: async (input) => { revoked = input; } },
  };
  const controller = new AgentKnowledgeAdminController(prisma);
  const result = await controller.revoke('tributai', { orgId: 'org1', documentId: 'doc1' }, { user: { id: 'admin' } });
  assert.equal(result.ok, true);
  assert.equal(revoked.create.value, 'disabled');
});
