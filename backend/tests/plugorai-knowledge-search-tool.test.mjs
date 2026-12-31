import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KnowledgeSearchTool } from '../dist/agents/knowledge-search-tool.js';

const context = { orgId: 'org1', principalId: 'u1', agentId: 'tributai' };
const privacy = { mask: (text) => ({ masked: text.replaceAll('SECRET', '[MASKED]') }) };
const hits = [
  { chunkId: 'a', documentTitle: 'Allowed SECRET', content: 'Visible SECRET' },
  { chunkId: 'b', documentTitle: 'Forbidden', content: 'Never reveal' },
];

test('knowledge tool rejects malformed and oversized inputs', () => {
  const tool = new KnowledgeSearchTool({}, {}, privacy);
  for (const value of [null, { query: '', limit: 1 }, { query: 'q', limit: 7 }, { query: 'q', limit: 1.5 }, { query: 'x'.repeat(1001), limit: 1 }]) {
    assert.throws(() => tool.validateInput(value));
  }
});

test('knowledge tool scopes search, enforces ACL and masks output', async () => {
  let options;
  const rag = { search: async (_query, _limit, _filters, scope) => { options = scope; return hits; } };
  const knowledge = { filterChunks: async (agentId, orgId) => {
    assert.equal(agentId, 'tributai'); assert.equal(orgId, 'org1'); return new Set(['a']);
  } };
  const tool = new KnowledgeSearchTool(rag, knowledge, privacy);
  const result = await tool.run(tool.validateInput({ query: 'hello', limit: 2 }), context);
  assert.deepEqual(options, { orgId: 'org1', orgIds: ['org1'] });
  assert.deepEqual(result, [{ chunkId: 'a', title: 'Allowed [MASKED]', excerpt: 'Visible [MASKED]', source: null }]);
});

test('knowledge tool returns no evidence when agent ACL denies all', async () => {
  const tool = new KnowledgeSearchTool({ search: async () => hits }, { filterChunks: async () => new Set() }, privacy);
  assert.deepEqual(await tool.run({ query: 'hello', limit: 2 }, context), []);
});
