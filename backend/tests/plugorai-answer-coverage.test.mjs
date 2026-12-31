import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateAnswerCoverage } from '../dist/agents/answer-coverage-validator.js';
const sources = [{ id: '1', title: 'Manual' }, { id: '2', title: 'Norma' }];

test('rejects an uncited substantive line even when another line is cited', () => {
  const result = validateAnswerCoverage('Informação citada [1].\nOutra afirmação sem referência.', sources, '2027-01-01');
  assert.equal(result.valid, false);
  assert.deepEqual(result.uncitedLines, [2]);
});

test('accepts separately cited lines', () => {
  const result = validateAnswerCoverage('- Procedimento [1]\n- Exceção [2]', sources, '2027-01-01');
  assert.equal(result.valid, true);
});

test('rejects references not in evidence', () => {
  const result = validateAnswerCoverage('Conclusão [3]', sources, '2027-01-01');
  assert.equal(result.valid, false);
  assert.deepEqual(result.unknownReferences, ['3']);
});
