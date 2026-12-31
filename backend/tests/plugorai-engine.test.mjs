import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PlugorAiEngine } from '../dist/agents/plugorai-engine.js';
import { TRIBUTAI_AGENT } from '../dist/agents/agent-catalog.js';
const access = { principalType: 'user', principalId: 'u1', orgId: 'o1', agentId: 'tributai', action: 'chat' };
const privacy = { mask: (text) => ({ masked: text }) };
const hit = { chunkId: 'c1', content: 'O procedimento exige confirmação.', score: 0.9, documentTitle: 'Manual', source: null, documentType: 'knowledge' };
const gate = { assertAllowed: async () => TRIBUTAI_AGENT };
const knowledge = { filterChunks: async () => new Set(['c1']) };
function llmReturning(answer, inspect) {
  return { chat: async (messages) => {
    if (messages[0].content.includes('verificador semântico')) {
      const payload = JSON.parse(messages[1].content);
      const claims = payload.answer.split(/\r?\n/).flatMap((line, index) => {
        if (!line.trim() || /^#{1,6}\s+/.test(line.trim())) return [];
        return [{
          line: index + 1,
          supported: true,
          sourceIds: [...new Set(Array.from(line.matchAll(/\[((?:W)?\d+)\]/g), (match) => match[1]))],
        }];
      });
      return JSON.stringify({ claims });
    }
    inspect?.(messages);
    return answer;
  } };
}

test('engine abstains without evidence', async () => {
  const engine = new PlugorAiEngine(gate, { search: async () => [] }, { chat: async () => { throw new Error('unexpected'); } }, privacy, knowledge);
  assert.equal((await engine.answer({ access, question: 'Regra?' })).status, 'insufficient_evidence');
});

test('engine rejects citations absent from supplied sources', async () => {
  const engine = new PlugorAiEngine(gate, { search: async () => [hit] }, { chat: async () => 'Conclusão [9].' }, privacy, knowledge);
  assert.equal((await engine.answer({ access, question: 'Regra?' })).status, 'unverified');
});

test('engine answers only when cited evidence is authorized', async () => {
  const engine = new PlugorAiEngine(gate, { search: async () => [hit] }, llmReturning('Conforme manual [1].'), privacy, knowledge);
  assert.equal((await engine.answer({ access, question: 'Regra?' })).status, 'answered');
});

test('memory is masked contextual preference and never evidence', async () => {
  let system = '';
  const engine = new PlugorAiEngine(
    gate,
    { search: async () => [hit] },
    llmReturning('Conforme manual [1].', (messages) => { system = messages[0].content; }),
    privacy,
    knowledge,
  );
  const result = await engine.answer({ access, question: 'Regra?', memory: ['Prefere respostas concisas.'] });
  assert.equal(result.status, 'answered');
  assert.match(system, /Prefere respostas concisas/);
  assert.match(system, /nunca podem sustentar uma resposta/);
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

test('engine does not retrieve private knowledge without the separate read grant', async () => {
  let searched = false;
  const authorization = {
    assertAllowed: async (request) => {
      if (request.action === 'read_knowledge') throw new Error('Access denied');
      return TRIBUTAI_AGENT;
    },
  };
  const engine = new PlugorAiEngine(authorization, { search: async () => { searched = true; return [hit]; } }, {}, privacy, knowledge);
  assert.equal((await engine.answer({ access, question: 'Regra?' })).status, 'insufficient_evidence');
  assert.equal(searched, false);
});

test('web research requires per-request opt-in and agent permission', async () => {
  let webSearches = 0;
  const rag = {
    search: async () => [],
    searchWeb: async () => {
      webSearches++;
      return [{ ...hit, chunkId: 'web-1', content: 'Informação pública verificável.', documentTitle: 'Fonte pública', source: 'https://example.org' }];
    },
  };
  const permittedGate = { assertAllowed: async () => ({ ...TRIBUTAI_AGENT, allowWebSearch: true }) };
  const llm = llmReturning('A fonte pública informa esse procedimento [W1].', (messages) => {
    assert.match(messages[0].content, /\[W1\]/);
  });
  const engine = new PlugorAiEngine(permittedGate, rag, llm, privacy, knowledge);

  assert.equal((await engine.answer({ access, question: 'Regra?' })).status, 'insufficient_evidence');
  assert.equal(webSearches, 0);

  const disabledAgent = new PlugorAiEngine(
    { assertAllowed: async () => TRIBUTAI_AGENT },
    rag,
    llm,
    privacy,
    knowledge,
  );
  assert.equal((await disabledAgent.answer({ access, question: 'Regra?', allowWebSearch: true })).status, 'insufficient_evidence');
  assert.equal(webSearches, 0);

  const answer = await engine.answer({ access, question: 'Regra?', allowWebSearch: true });
  assert.equal(answer.status, 'answered');
  assert.equal(answer.sources[0].id, 'W1');
  assert.equal(webSearches, 1);
});

test('web research is not used when authorized internal evidence is available', async () => {
  let webSearches = 0;
  const rag = {
    search: async () => [hit],
    searchWeb: async () => { webSearches++; return []; },
  };
  const engine = new PlugorAiEngine(
    { assertAllowed: async () => ({ ...TRIBUTAI_AGENT, allowWebSearch: true }) },
    rag,
    llmReturning('O procedimento exige confirmação [1].'),
    privacy,
    knowledge,
  );
  assert.equal((await engine.answer({ access, question: 'Regra?', allowWebSearch: true })).status, 'answered');
  assert.equal(webSearches, 0);
});

test('autonomous tool selection requires explicit opt-in and both tool and knowledge grants', async () => {
  let planCalls = 0;
  let executions = 0;
  let answerCalls = 0;
  const llm = { chat: async (messages) => {
    if (messages[0].content.includes('Crie um plano')) {
      planCalls++;
      return '{"steps":[{"tool":"knowledge_search","query":"procedimento"}]}';
    }
    if (messages[0].content.includes('verificador semântico')) {
      const payload = JSON.parse(messages[1].content);
      return JSON.stringify({ claims: [{ line: 1, supported: true, sourceIds: ['1'] }] });
    }
    answerCalls++;
    return 'O procedimento exige confirmação [1].';
  } };
  const gateway = {
    execute: async (input) => {
      executions++;
      assert.equal(input.access.action, 'execute_tool');
      return [{ chunkId: 'c2', title: 'Manual de processo', excerpt: 'A confirmação é necessária antes do envio.', source: 'https://example.org/manual' }];
    },
  };
  const authorization = {
    assertAllowed: async (request) => {
      if (request.action === 'chat') return { ...TRIBUTAI_AGENT, allowedTools: ['knowledge_search'] };
      return { ...TRIBUTAI_AGENT, allowedTools: ['knowledge_search'] };
    },
    hasAccess: async (request) => request.action === 'execute_tool' || request.action === 'read_knowledge',
  };
  const rag = { search: async () => [], searchWeb: async () => [] };
  const engine = new PlugorAiEngine(authorization, rag, llm, privacy, knowledge, gateway);
  assert.equal((await engine.answer({ access, question: 'Regra?' })).status, 'insufficient_evidence');
  assert.equal(planCalls, 0);
  assert.equal(executions, 0);

  const result = await engine.answer({ access, question: 'Regra?', allowTools: true });
  assert.equal(result.status, 'answered');
  assert.equal(result.sources[0].id, '1');
  assert.equal(planCalls, 1);
  assert.equal(executions, 1);
  assert.equal(answerCalls, 1);
});

test('autonomous tools do not run without explicit execute and read grants', async () => {
  let planCalls = 0;
  const llm = { chat: async () => { planCalls++; return '{"steps":[]}'; } };
  const authorization = {
    assertAllowed: async () => ({ ...TRIBUTAI_AGENT, allowedTools: ['knowledge_search'] }),
    hasAccess: async (request) => request.action === 'read_knowledge',
  };
  const engine = new PlugorAiEngine(
    authorization,
    { search: async () => [], searchWeb: async () => [] },
    llm,
    privacy,
    knowledge,
    { execute: async () => { throw new Error('must not execute'); } },
  );
  assert.equal((await engine.answer({ access, question: 'Regra?', allowTools: true })).status, 'insufficient_evidence');
  assert.equal(planCalls, 0);
});
