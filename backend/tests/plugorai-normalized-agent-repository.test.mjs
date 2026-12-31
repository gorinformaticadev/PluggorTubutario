import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NormalizedAgentRepository } from '../dist/agents/normalized-agent-repository.js';

const request = { principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'tributai', action: 'chat' };

test('normalized repository denies malformed grants', async () => {
  const repo = new NormalizedAgentRepository({ $queryRaw: async () => [{ principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'tributai', actions: '["admin"]', active: true }] });
  assert.deepEqual(await repo.getGrants(request), []);
});

test('normalized repository rejects grants with mismatched scope', async () => {
  const repo = new NormalizedAgentRepository({ $queryRaw: async () => [{ principalType: 'user', principalId: 'u1', orgId: 'o2', agentId: 'tributai', actions: '["chat"]', active: true }] });
  assert.deepEqual(await repo.getGrants(request), []);
});

test('normalized repository requires active user membership', async () => {
  const repo = new NormalizedAgentRepository({ membership: { findFirst: async () => null } });
  await assert.rejects(() => repo.assertPrincipalOrganization(request), /Access denied/);
});
