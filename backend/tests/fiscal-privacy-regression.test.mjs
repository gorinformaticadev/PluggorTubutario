import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PrivacyService } from '../dist/privacy/privacy.service.js';
import { FiscalEvidenceController } from '../dist/agent/fiscal-evidence.controller.js';

const privacy = new PrivacyService();
const key = '1'.repeat(44);

test('masks 44-digit NF-e key without retaining raw digits', () => {
  const input = `Chave ${key}`;
  assert.equal(privacy.hasSensitive(input), true);
  assert.ok(privacy.detect(input).some((m) => m.type === 'NFE_ACCESS_KEY'));
  assert.ok(!privacy.mask(input).masked.includes(key));
});

test('does not mask partial 44-digit substrings of longer numbers', () => {
  assert.ok(!privacy.detect('1'.repeat(45)).some((m) => m.type === 'NFE_ACCESS_KEY'));
});

test('masks future web evidence as well as internal evidence', async () => {
  const entry = { chunkId: 'w1', content: key, documentTitle: `Nota ${key}`, source: `https://<scrubbed-url-domain>/$%7Bkey%7D%60`, score: 1, documentType: 'web' };
  const controller = new FiscalEvidenceController({ investigate: async () => ({ base: [entry], web: [entry], searchedWeb: true, evidenceAvailable: true }) }, privacy);
  const result = await controller.search({ question: 'IBS' }, { user: { id: 'u' } });
  assert.ok(!JSON.stringify(result).includes(key));
  assert.equal(result.web.length, 1);
});
