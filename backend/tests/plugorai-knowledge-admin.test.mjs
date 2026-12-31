import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentKnowledgeAdminController } from '../dist/agents/agent-knowledge-admin.controller.js';

test('knowledge revocation rejects non-admin membership', async () => {
  const prisma = {
    membership: { findFirst: async () => null },
  };
  const controller = new AgentKnowledgeAdminController(prisma);
  await assert.rejects(() => controller.revoke('tributai', { orgId: 'org1', documentId: 'doc1' }, { user: { id: 'u1' } }), (err) => err.status === 403);
});
