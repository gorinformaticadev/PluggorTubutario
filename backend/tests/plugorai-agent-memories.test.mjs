import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScopedAgentMemories } from '../dist/agents/scoped-agent-memories.js';

const scope = { principalType: 'user', principalId: 'user-1', orgId: 'org-1', agentId: 'tax-agent' };
const privacy = { mask: (value) => ({ masked: value.replace('secret', '[REDACTED]') }) };

test('agent memories query personal and organization scopes for only the selected agent', async () => {
  const queries = [];
  const memories = new ScopedAgentMemories({
    plugorAgentMemory: {
      findMany: async ({ where }) => {
        queries.push(where);
        return [];
      },
    },
  }, privacy);

  await memories.list(scope);
  assert.deepEqual(queries[0], {
    orgId: 'org-1',
    agentId: 'tax-agent',
    OR: [
      { scopeType: 'user', scopeId: 'user-1' },
      { scopeType: 'organization', scopeId: 'org-1' },
    ],
  });
});

test('agent memory context is masked and remains separated by scope', async () => {
  const memories = new ScopedAgentMemories({
    plugorAgentMemory: {
      findMany: async ({ where }) => where.scopeType === 'user'
        ? [{ title: 'Preferência', content: 'secret pessoal' }]
        : [{ title: 'Política', content: 'secret organizacional' }],
    },
  }, privacy);

  assert.deepEqual(await memories.context(scope), [
    'Pessoal: Preferência - [REDACTED] pessoal',
    'Organizacional: Política - [REDACTED] organizacional',
  ]);
});

test('application principals receive only organization memory, never a colliding user scope', async () => {
  const queries = [];
  const memories = new ScopedAgentMemories({
    plugorAgentMemory: {
      findMany: async ({ where }) => {
        queries.push(where);
        return where.scopeType === 'organization'
          ? [{ title: 'Policy', content: 'Shared context' }]
          : [];
      },
    },
  }, privacy);
  const applicationScope = { ...scope, principalType: 'application', principalId: 'user-1' };

  assert.deepEqual(await memories.context(applicationScope), ['Organizacional: Policy - Shared context']);
  assert.deepEqual(queries.map((query) => query.scopeType), ['organization']);
});

test('agent memories are bounded and tied to the authenticated owner', async () => {
  let created;
  const memories = new ScopedAgentMemories({
    plugorAgentMemory: {
      count: async () => 0,
      create: async (input) => { created = input.data; return input.data; },
    },
  }, privacy);

  await memories.create(scope, 'user-1', { scopeType: 'user', title: 'Preferência', content: '  resposta breve  ' });
  assert.equal(created.scopeId, 'user-1');
  assert.equal(created.ownerUserId, 'user-1');
  assert.equal(created.orgId, 'org-1');
  assert.equal(created.agentId, 'tax-agent');
  assert.equal(created.content, 'resposta breve');
  await assert.rejects(
    () => memories.create(scope, 'user-1', { scopeType: 'organization', content: 'a'.repeat(2001) }),
    /2000 caracteres/,
  );
});
