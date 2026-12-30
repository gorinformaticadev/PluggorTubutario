import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FiscalInvestigationService } from '../dist/agent/fiscal-investigation.service.js';

const evidence = { chunkId: 'c1', content: 'Manual ERP', score: 0.8, documentTitle: 'ERP', source: null, documentType: 'knowledge' };

test('checks organization membership before retrieving knowledge', async () => {
  let searched = false;
  const service = new FiscalInvestigationService({ search: async () => { searched = true; return []; } }, {
    assertMembership: async () => { throw new Error('denied'); },
  });
  await assert.rejects(() => service.investigate({ userId: 'u', orgId: 'other', question: 'IBS' }), /denied/);
  assert.equal(searched, false);
});

test('combines internal and external evidence when explicitly requested', async () => {
  const calls = [];
  const service = new FiscalInvestigationService({
    search: async (_q, _k, _h, scope) => { calls.push(scope); return [evidence]; },
    searchWeb: async (q) => { assert.equal(q, 'legislacao IBS CBS'); return [{ ...evidence, chunkId: 'w1', kind: 'web' }]; },
  }, { assertMembership: async () => true });
  const result = await service.investigate({ userId: 'u', orgId: 'org1', question: 'XML privado', publicWebQuery: 'legislacao IBS CBS' });
  assert.equal(result.base.length, 1);
  assert.equal(result.web.length, 1);
  assert.equal(result.searchedWeb, true);
  assert.equal(calls[0].orgId, 'org1');
});

test('does not send private question to public search by default', async () => {
  const service = new FiscalInvestigationService({ search: async () => [evidence], searchWeb: async () => { throw new Error('must not search'); } }, { assertMembership: async () => true });
  const result = await service.investigate({ userId: 'u', question: 'Nota privada 123' });
  assert.equal(result.searchedWeb, false);
  assert.equal(result.evidenceAvailable, true);
});

test('blocks obvious fiscal identifiers in public queries', async () => {
  const service = new FiscalInvestigationService({ search: async () => [], searchWeb: async () => { throw new Error('must not search'); } }, { assertMembership: async () => true });
  await assert.rejects(() => service.investigate({ userId: 'u', question: 'teste', publicWebQuery: 'CNPJ 12345678000199' }), /identifiers/);
});
