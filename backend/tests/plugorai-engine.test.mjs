import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PlugorAiEngine } from '../dist/agents/plugorai-engine.js';
import { TRIBUTAI_AGENT } from '../dist/agents/agent-catalog.js';

const access = { principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'tributai', action: 'chat' };
const privacy = { mask: (text) => ({ masked: text }) };
const hit = { chunkId: 'c1', content: 'O procedimento exige confirmação.', score: 0.9, documentTitle: 'Manual', source: null, documentType: 'knowledge' };
const gate = { assertAllowed: async () => TRIBUTAI_AGENT };

test('engine refuses to invent answers when no evidence exists', async () => {
  const engine = new PlugorAiEngine(gate, { search: async () => [] }, { chat: async () => { throw new Error('must not call model'); } }, privacy);
  const result = await engine.answer({ access, question: 'Qual a regra?' });
  assert.equal(result.status, 'insufficient_evidence');
});

test('engine refuses unsupported model citations', async () => {
  const engine = new PlugorAiEngine(gate, { search: async () => [hit] }, { chat: async () => 'Conclusão [9].' }, privacy);
  const result = await engine.answer({ access, question: 'Qual a regra?' });
  assert.equal(result.status, 'unverified');
});

test('engine returns cited answers with bounded sources', async () => {
  let scoped;
  const engine = new PlugorAiEngine(gate, { search: async (_q, _k, _h, scope) => { scoped = scope; return [hit]; } }, { chat: async () => 'Conforme manual [1].' }, privacy);
  const result = await engine.answer({ access, question: 'Qual a regra?' });
  assert.equal(result.status, 'answered');
  assert.equal(result.sources[0].id, '1');
  assert.equal(scoped.orgId, 'o1');
});

test('engine checks authorization before searching', async () => {
  let searched = false;
  const engine = new PlugorAiEngine({ assertAllowed: async () => { throw new Error('Access denied'); } }, { search: async () => { searched = true; return []; } }, {}, privacy);
  await assert.rejects(() => engine.answer({ access, question: 'Teste' }), /Access denied/);
  assert.equal(searched, false);
});
