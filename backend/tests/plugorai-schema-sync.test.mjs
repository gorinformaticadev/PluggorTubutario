import { test } from 'node:test';
import assert from 'node:assert/strict';
import { synchronizeSchema } from '../scripts/sync-plugorai-prisma.mjs';

const fixture = `datasource db { provider = "sqlite" }\nmodel User {\n  id String @id\n}\nmodel Organization {\n  id String @id\n}\nmodel Document {\n  id String @id\n}\n`;

test('schema sync adds all normalized models and document back-reference', () => {
  const output = synchronizeSchema(fixture);
  for (const name of [
    'PlugorAgent',
    'PlugorAgentGrant',
    'PlugorApplicationCredential',
    'PlugorAgentDocument',
    'PlugorUsageCounter',
    'PlugorAgentConversation',
    'PlugorAgentMessage',
    'PlugorAgentMemory',
    'PlugorApplicationQuota',
  ]) {
    assert.match(output, new RegExp(`model ${name} \\{`));
  }
  assert.match(output, /plugorAgentDocuments PlugorAgentDocument\[\]/);
});

test('schema sync is idempotent', () => {
  const once = synchronizeSchema(fixture);
  assert.equal(synchronizeSchema(once), once);
});

test('schema sync rejects partial state', () => {
  assert.throws(() => synchronizeSchema(fixture + '\nmodel PlugorAgent { id String @id }'), /Partially synchronized/);
});

test('schema sync refuses missing Document model', () => {
  assert.throws(() => synchronizeSchema('model User { id String @id }'), /Document model not found/);
});

test('schema sync rejects partial conversation models', () => {
  assert.throws(
    () => synchronizeSchema(fixture + '\nmodel PlugorAgentConversation { id String @id }'),
    /Partially synchronized conversation schema/,
  );
});

test('schema sync rejects partial agent memory models', () => {
  assert.throws(
    () => synchronizeSchema(fixture + '\nmodel PlugorAgentMemory { id String @id }'),
    /Partially synchronized agent memory schema/,
  );
});

test('schema sync rejects partial application quota models', () => {
  assert.throws(
    () => synchronizeSchema(fixture + '\nmodel PlugorApplicationQuota { id String @id }'),
    /Partially synchronized application quota schema/,
  );
});
