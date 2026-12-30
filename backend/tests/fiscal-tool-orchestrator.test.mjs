import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FiscalToolOrchestrator } from '../dist/agent/fiscal-tool-orchestrator.js';

const ctx = { userId: 'user-1', orgId: 'org-1', requestId: 'req-1' };

test('runs authorized read-only tools in order and passes identity scope', async () => {
  const calls = [];
  const runner = new FiscalToolOrchestrator([
    { name: 'lookup', readOnly: true, execute: async (input, context) => { calls.push({ input, context }); return { value: 1 }; } },
  ]);
  const result = await runner.execute([{ tool: 'lookup', input: { code: '123' } }], ctx);
  assert.equal(result.completed, true);
  assert.equal(result.results[0].output.value, 1);
  assert.deepEqual(calls[0].context, ctx);
});

test('rejects unknown tools before executing any step', async () => {
  let called = false;
  const runner = new FiscalToolOrchestrator([{ name: 'lookup', readOnly: true, execute: async () => { called = true; } }]);
  await assert.rejects(() => runner.execute([{ tool: 'lookup' }, { tool: 'delete_invoice' }], ctx), /not allowed/);
  assert.equal(called, false);
});

test('rejects write-capable tools and oversized plans', async () => {
  assert.throws(() => new FiscalToolOrchestrator([{ name: 'write', readOnly: false, execute: async () => {} }]));
  const runner = new FiscalToolOrchestrator([{ name: 'lookup', readOnly: true, execute: async () => null }], 1);
  await assert.rejects(() => runner.execute([{ tool: 'lookup' }, { tool: 'lookup' }], ctx));
});

test('stops after failure and does not leak exception details', async () => {
  let called = false;
  const runner = new FiscalToolOrchestrator([
    { name: 'fail', readOnly: true, execute: async () => { throw new Error('secret-credential'); } },
    { name: 'next', readOnly: true, execute: async () => { called = true; } },
  ]);
  const result = await runner.execute([{ tool: 'fail' }, { tool: 'next' }], ctx);
  assert.equal(result.completed, false);
  assert.equal(called, false);
  assert.ok(!JSON.stringify(result).includes('secret-credential'));
});
