import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaAgentRepository } from '../dist/agents/prisma-agent-repository.js';

const request = { principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'tributai', action: 'chat' };

test('setting mode does not touch normalized storage', async () => {
  const repo = new PrismaAgentRepository({ setting: { findUnique: async () => null }, $queryRaw: async () => { throw new Error('unexpected normalized read'); } }, 'setting');
  assert.deepEqual(await repo.getGrants(request), []);
});

test('normalized mode does not fall back to Setting on database error', async () => {
  let legacyRead = false;
  const repo = new PrismaAgentRepository({ $queryRaw: async () => { throw new Error('normalized database unavailable'); }, setting: { findUnique: async () => { legacyRead = true; return null; } } }, 'normalized');
  await assert.rejects(() => repo.getGrants(request), /normalized database unavailable/);
  assert.equal(legacyRead, false);
});

test('normalized mode uses normalized grants only', async () => {
  const repo = new PrismaAgentRepository({ $queryRaw: async () => [{ principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'tributai', actions: '["chat"]', active: true }] }, 'normalized');
  assert.equal((await repo.getGrants(request)).length, 1);
});
