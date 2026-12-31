import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentToolGateway } from '../dist/agents/agent-tool-gateway.js';
import { KnowledgeSearchTool } from '../dist/agents/knowledge-search-tool.js';

const access = { principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'tributai', action: 'execute_tool', tool: 'knowledge_search' };
const args = { query: 'hello', limit: 1 };

test('knowledge search requires both execute_tool and read_knowledge grants', async () => {
  let called = false;
  const gate = { assertAllowed: async ({ action }) => { if (action === 'read_knowledge') throw new Error('Access denied'); } };
  const tool = new KnowledgeSearchTool({ search: async () => { called = true; return []; } }, { filterChunks: async () => new Set() }, { mask: (v) => ({ masked: v }) });
  const gateway = new AgentToolGateway(gate, [tool]);
  await assert.rejects(() => gateway.execute({ access, toolName: 'knowledge_search', arguments: args }), /Access denied/);
  assert.equal(called, false);
});

test('knowledge search checks additional permission before invoking search', async () => {
  const seen = [];
  const tool = new KnowledgeSearchTool({ search: async () => [] }, { filterChunks: async () => new Set() }, { mask: (v) => ({ masked: v }) });
  const gateway = new AgentToolGateway({ assertAllowed: async ({ action }) => { seen.push(action); } }, [tool]);
  assert.deepEqual(await gateway.execute({ access, toolName: 'knowledge_search', arguments: args }), []);
  assert.deepEqual(seen, ['execute_tool', 'read_knowledge']);
});
