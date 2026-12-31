import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSemanticReview } from '../dist/agents/semantic-evidence-verifier.js';

const answer = 'O procedimento exige confirmação [1].\nA unidade funciona aos sábados [2].';
const evidence = [
  { id: '1', content: 'A confirmação do procedimento deve ser realizada antes do envio.' },
  { id: '2', content: 'Atendimento de segunda a sexta-feira.' },
];

test('semantic gate requires every line to be supported by its cited source', () => {
  assert.equal(validateSemanticReview(answer, evidence, {
    claims: [
      { line: 1, supported: true, sourceIds: ['1'] },
      { line: 2, supported: true, sourceIds: ['2'] },
    ],
  }), true);
});

test('semantic gate fails closed for unsupported, missing, malformed, or uncited claims', () => {
  for (const review of [
    { claims: [{ line: 1, supported: true, sourceIds: ['1'] }, { line: 2, supported: false, sourceIds: ['2'] }] },
    { claims: [{ line: 1, supported: true, sourceIds: ['1'] }] },
    { claims: [{ line: 1, supported: true, sourceIds: ['1'] }, { line: 2, supported: true, sourceIds: ['W9'] }] },
    { claims: [{ line: 1, supported: true, sourceIds: ['1'] }, { line: 2, supported: true, sourceIds: [] }] },
    'not json',
  ]) {
    assert.equal(validateSemanticReview(answer, evidence, review), false);
  }
});
