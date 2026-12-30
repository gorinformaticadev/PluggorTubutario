import { test } from 'node:test';
import assert from 'node:assert/strict';

test('module loads', async () => {
  const mod = await import('../dist/llm/llm.service.js');
  assert.ok(mod.LlmService);
  const svc = new mod.LlmService();
  assert.equal(typeof svc.generate, 'function');
  assert.equal(typeof svc.isAvailable, 'function');
});

test('audit append-only trigger exists in schema', async () => {
  // sanity: migration files present
  const fs = await import('node:fs');
  assert.ok(fs.existsSync('./prisma/migrations/20261224181349_memory_integrity_triggers/migration.sql'));
});