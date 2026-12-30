import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateEvidence } from '../dist/agent/evidence-validator.js';

test('strict policy rejects source without validity metadata', () => {
  const check = validateEvidence('Regra [1]', [{ id: '1', title: 'Regra' }], '2027-01-01', { requireValidityMetadata: true });
  assert.equal(check.valid, false);
  assert.deepEqual(check.missingValidity, ['1']);
});

test('non-legal ERP manuals may use non-strict policy', () => {
  const check = validateEvidence('Tela [1]', [{ id: '1', title: 'Manual ERP' }], '2027-01-01');
  assert.equal(check.valid, true);
});

test('strict policy accepts a valid start date', () => {
  const check = validateEvidence('Norma [W1]', [{ id: 'W1', title: 'Norma', validFrom: '2027-01-01' }], '2027-02-01', { requireValidityMetadata: true });
  assert.equal(check.valid, true);
});
