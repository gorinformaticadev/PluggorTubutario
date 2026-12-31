import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAgentToolPlan } from '../dist/agents/agent-tool-planner.js';

test('tool planner accepts only a bounded allowlisted read-only plan', () => {
  assert.deepEqual(parseAgentToolPlan('{"steps":[]}', ['knowledge_search']), []);
  assert.deepEqual(
    parseAgentToolPlan('{"steps":[{"tool":"knowledge_search","query":" procedimento "}]}', ['knowledge_search']),
    [{ tool: 'knowledge_search', query: 'procedimento' }],
  );
});

test('tool planner rejects unapproved, write-capable, malformed, or oversized plans', () => {
  for (const [plan, allowlist] of [
    ['{"steps":[{"tool":"knowledge_search","query":"x"}]}', []],
    ['{"steps":[{"tool":"delete_document","query":"x"}]}', ['delete_document']],
    ['{"steps":[{"tool":"knowledge_search","query":"x"},{"tool":"knowledge_search","query":"y"}]}', ['knowledge_search']],
    ['{"steps":[{"tool":"knowledge_search","query":"   "}]}', ['knowledge_search']],
    ['not json', ['knowledge_search']],
    [`{"steps":[]}${' '.repeat(4000)}`, ['knowledge_search']],
  ]) {
    assert.throws(() => parseAgentToolPlan(plan, allowlist));
  }
});
