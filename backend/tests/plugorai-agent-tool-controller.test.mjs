import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentToolController } from '../dist/agents/agent-tool.controller.js';

test('agent tool endpoint rejects requests without authenticated identity', async () => {
  const controller = new AgentToolController({}, {}, {});
  await assert.rejects(
    () => controller.search('tributai', { orgId: 'org1', query: 'test', limit: 2 }, { user: null }),
    (error) => error.status === 403,
  );
});

test('agent tool endpoint rejects unauthorized execution', async () => {
  const prisma = { membership: { findFirst: async () => null } };
  const controller = new AgentToolController(prisma, {}, {});
  await assert.rejects(
    () => controller.search('tributai', { orgId: 'org1', query: 'test', limit: 2 }, { user: { id: 'u1' } }),
    (error) => error.status === 403,
  );
});
