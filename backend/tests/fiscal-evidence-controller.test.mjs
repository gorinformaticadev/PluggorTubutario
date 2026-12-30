import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FiscalEvidenceController } from '../dist/agent/fiscal-evidence.controller.js';

const mask = { mask: (value) => ({ masked: String(value).replaceAll('12345678901', '[REDACTED]') }) };

test('evidence endpoint rejects missing authenticated user', async () => {
  const controller = new FiscalEvidenceController({ investigate: async () => { throw new Error('should not execute'); } }, mask);
  await assert.rejects(() => controller.search({ question: 'IBS' }, { user: {} }), /Não autenticado/);
});

test('evidence endpoint masks input and all returned evidence fields', async () => {
  let received;
  const investigation = { investigate: async (input) => {
    received = input;
    return { base: [{ chunkId: 'c1', content: 'Cliente 12345678901', documentTitle: 'ERP 12345678901', source: 'https://<scrubbed-url-domain>/12345678901', score: 1, documentType: 'knowledge' }], web: [], searchedWeb: false, evidenceAvailable: true };
  } };
  const controller = new FiscalEvidenceController(investigation, mask);
  const result = await controller.search({ question: 'CPF 12345678901', orgId: 'org1' }, { user: { id: 'user1' } });
  assert.ok(!received.question.includes('12345678901'));
  assert.equal(received.orgId, 'org1');
  assert.ok(!JSON.stringify(result).includes('12345678901'));
  assert.equal(result.base.length, 1);
});

test('evidence endpoint does not suppress authorization failures', async () => {
  const controller = new FiscalEvidenceController({ investigate: async () => { throw new Error('organization denied'); } }, mask);
  await assert.rejects(() => controller.search({ question: 'IBS', orgId: 'other' }, { user: { id: 'u' } }), /organization denied/);
});
