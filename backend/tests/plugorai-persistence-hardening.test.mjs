import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaAgentRepository } from '../dist/agents/prisma-agent-repository.js';

function db() {
  const records = new Map();
  return { records, setting: {
    findUnique: async ({ where }) => records.has(where.key) ? { value: records.get(where.key) } : null,
    findMany: async () => [...records.entries()].filter(([key]) => key.startsWith('plugorai:agent:')).map(([key, value]) => ({ key, value })),
    upsert: async ({ where, create, update }) => records.set(where.key, records.has(where.key) ? update.value : create.value),
  } };
}

test('malformed agent records cannot be resolved or break catalog listing', async () => {
  const prisma = db();
  prisma.records.set('plugorai:agent:bad', '{invalid');
  const repo = new PrismaAgentRepository(prisma);
  assert.equal(await repo.resolveAgent('bad'), undefined);
  assert.ok((await repo.listAgents()).some((agent) => agent.id === 'tributai'));
});

test('malformed or mismatched grants are denied', async () => {
  const prisma = db();
  const repo = new PrismaAgentRepository(prisma);
  const request = { principalType: 'user', principalId: 'u1', orgId: 'org1', agentId: 'tributai', action: 'chat' };
  const key = 'plugorai:grant:user:org1:tributai:u1';
  prisma.records.set(key, '{bad');
  assert.deepEqual(await repo.getGrants(request), []);
  prisma.records.set(key, JSON.stringify({ principalType: 'user', principalId: 'u2', orgId: 'org1', agentId: 'tributai', actions: ['chat'], active: true }));
  assert.deepEqual(await repo.getGrants(request), []);
  prisma.records.set(key, JSON.stringify({ principalType: 'user', principalId: 'u1', orgId: 'org1', agentId: 'tributai', actions: ['superuser'], active: true }));
  assert.deepEqual(await repo.getGrants(request), []);
});
