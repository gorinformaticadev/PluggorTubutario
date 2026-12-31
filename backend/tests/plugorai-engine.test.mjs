import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PlugorAiEngine } from '../dist/agents/plugorai-engine.js';
import { TRIBUTAI_AGENT } from '../dist/agents/agent-catalog.js';
const access = { principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'tributai', action: 'chat' };
const privacy = { mask: (text) => ({ masked: text }) };
const hit = { chunkId: 'c1', content: 'O procedimento exige confirmação.', score: 0.9, documentTitle: 'Manual', source: null, documentType: 'knowledge' };
const gate = { assertAllowed: async () => TRIBUTAI_AGENT };
const knowledge = { filterChunks: async () => new Set(['c1']) };

test('engine abstains without evidence', async () => {
  const engine = new PlugorAiEngine(gate, { search: async () => [] }, { chat: async () => { throw new Error('unexpected'); } }, privacy, knowledge);
  assert.equal((await engine.answer({ access, question: 'Regra?' })).status, 'insufficient_evidence');
});

test('engine rejects citations absent from supplied sources', async () => {
  const engine = new PlugorAiEngine(gate, { search: async () => [hit] }, { chat: async () => 'Conclusão [9].' }, privacy, knowledge);
  assert.equal((await engine.answer({ access, question: 'Regra?' })).status, 'unverified');
});

test('engine answers only when cited evidence is authorized', async () => {
  const engine = new PlugorAiEngine(gate, { search: async () => [hit] }, { chat: async () => 'Conforme manual [1].' }, privacy, knowledge);
  assert.equal((await engine.answer({ access, question: 'Regra?' })).status, 'answered');
});

test('engine never sends unauthorized chunks to the model', async () => {
  let called = false;
  const engine = new PlugorAiEngine(gate, { search: async () => [hit] }, { chat: async () => { called = true; return ''; } }, privacy, { filterChunks: async () => new Set() });
  assert.equal((await engine.answer({ access, question: 'Regra?' })).status, 'insufficient_evidence');
  assert.equal(called, false);
});

test('engine authorizes before searching', async () => {
  let searched = false;
  const engine = new PlugorAiEngine({ assertAllowed: async () => { throw new Error('Access denied'); } }, { search: async () => { searched = true; return []; } }, {}, privacy, knowledge);
  await assert.rejects(() => engine.answer({ access, question: 'Regra?' }));
  assert.equal(searched, false);
});
