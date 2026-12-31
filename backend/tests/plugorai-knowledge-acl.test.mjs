import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentKnowledgeAccess } from '../dist/agents/agent-knowledge-access.js';

function fakePrisma() {
  const settings = new Map();
  return {
    document: { findFirst: async ({ where }) => where.id === 'doc1' ? { id: 'doc1' } : null },
    chunk: { findMany: async ({ where }) => where.id.in.includes('c1') ? [{ id: 'c1', documentId: 'doc1' }] : [] },
    setting: {
      upsert: async ({ where, create, update }) => { settings.set(where.key, settings.has(where.key) ? update.value : create.value); },
      findMany: async ({ where }) => [...settings.entries()].filter(([key, value]) => where.key.in.includes(key) && value === where.value).map(([key]) => ({ key })),
    },
  };
}

test('agent knowledge is deny-by-default and scoped to agent and organization', async () => {
  const acl = new AgentKnowledgeAccess(fakePrisma());
  assert.equal((await acl.filterChunks('tributai', 'org1', ['c1'])).size, 0);
  await acl.allowDocument('tributai', 'org1', 'doc1');
  assert.deepEqual([...await acl.filterChunks('tributai', 'org1', ['c1'])], ['c1']);
  assert.equal((await acl.filterChunks('legal', 'org1', ['c1'])).size, 0);
  assert.equal((await acl.filterChunks('tributai', 'org2', ['c1'])).size, 0);
});

test('revoking an assigned document immediately denies future retrieval', async () => {
  const acl = new AgentKnowledgeAccess(fakePrisma());
  await acl.allowDocument('tributai', 'org1', 'doc1');
  await acl.revokeDocument('tributai', 'org1', 'doc1');
  assert.equal((await acl.filterChunks('tributai', 'org1', ['c1'])).size, 0);
});
