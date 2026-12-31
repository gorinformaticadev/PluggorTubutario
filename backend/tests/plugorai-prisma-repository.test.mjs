import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaAgentRepository } from '../dist/agents/prisma-agent-repository.js';

function fakePrisma() {
  const settings = new Map();
  return {
    setting: {
      findUnique: async ({ where }) => settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null,
      findMany: async ({ where } = {}) => [...settings]
        .filter(([key]) => {
          if (!where) return true;
          if (where.key?.startsWith) return key.startsWith(where.key.startsWith);
          return where.OR?.some((part) => key.startsWith(part.key.startsWith)) ?? true;
        })
        .map(([key, value]) => ({ key, value })),
      upsert: async ({ where, create, update }) => { settings.set(where.key, settings.has(where.key) ? update.value : create.value); },
    },
    membership: { findFirst: async ({ where }) => where.userId === 'u1' && where.orgId === 'o1' ? { id: 'm1' } : null },
  };
}

test('persists agents and grants using Prisma settings', async () => {
  const repo = new PrismaAgentRepository(fakePrisma());
  await repo.saveAgent({ id: 'sales', name: 'Vendas', description: '', enabled: true, knowledgeScopes: [], allowedTools: [], allowWebSearch: false, requireCitations: true });
  assert.equal((await repo.resolveAgent('sales')).name, 'Vendas');
  assert.ok((await repo.listAgents()).some((a) => a.id === 'tributai'));
  await repo.saveGrant({ principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'sales', actions: ['chat'], active: true });
  const grants = await repo.getGrants({ principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'sales', action: 'chat' });
  assert.equal(grants.length, 1);
});

test('management grant listing is tenant scoped and validates canonical persisted keys', async () => {
  const prisma = fakePrisma();
  prisma.setting.findMany = async ({ where }) => [
    {
      key: 'plugorai:grant:user:o1:sales:u1',
      value: JSON.stringify({ principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'sales', actions: ['chat'], active: true }),
    },
    {
      key: 'plugorai:grant:user:o2:sales:u2',
      value: JSON.stringify({ principalType: 'user', principalId: 'u2', orgId: 'o1', agentId: 'sales', actions: ['chat'], active: true }),
    },
    {
      key: 'plugorai:grant:user:o1:sales:other',
      value: JSON.stringify({ principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'sales', actions: ['chat'], active: true }),
    },
  ].filter(({ key }) => where.OR.some((part) => key.startsWith(part.key.startsWith)));
  const grants = await new PrismaAgentRepository(prisma).listGrants('o1');
  assert.equal(grants.length, 1);
  assert.equal(grants[0].principalId, 'u1');
});

test('denies users without membership and application identities without adapter', async () => {
  const repo = new PrismaAgentRepository(fakePrisma());
  await assert.rejects(() => repo.assertPrincipalOrganization({ principalType: 'user', principalId: 'u2', orgId: 'o1', agentId: 'tributai', action: 'chat' }));
  await assert.rejects(() => repo.assertPrincipalOrganization({ principalType: 'application', principalId: 'app1', orgId: 'o1', agentId: 'tributai', action: 'chat' }));
});
