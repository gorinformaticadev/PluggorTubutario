import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateEvidence } from '../dist/agent/evidence-validator.js';

const sources = [
  { id: '1', title: 'Manual ERP', validFrom: '2026-01-01' },
  { id: 'W1', title: 'Norma', validFrom: '2027-01-01', validUntil: '2027-12-31' },
];

test('citations must refer to supplied evidence', () => {
  const check = validateEvidence('Procedimento [1], regra [W9].', sources, '2027-03-01');
  assert.equal(check.valid, false);
  assert.deepEqual(check.unknownIds, ['W9']);
});

test('uncited responses are not verified', () => {
  const check = validateEvidence('A alíquota é definitiva.', sources, '2027-03-01');
  assert.equal(check.valid, false);
  assert.equal(check.missingReferences, true);
});

test('out-of-period evidence fails closed', () => {
  const check = validateEvidence('Regra [W1].', sources, '2028-01-01');
  assert.equal(check.valid, false);
  assert.deepEqual(check.outsideValidity, ['W1']);
});

test('valid references within validity period pass identifier checks', () => {
  const check = validateEvidence('Manual [1] e norma [W1].', sources, '2027-03-01');
  assert.equal(check.valid, true);
});

test('invalid calendar dates are rejected', () => {
  assert.throws(() => validateEvidence('Teste [1]', sources, '2027-02-30'));
  assert.equal(validateEvidence('Teste [1]', [{ id: '1', title: 'X', validFrom: '2027-02-30' }], '2027-03-01').valid, false);
});
