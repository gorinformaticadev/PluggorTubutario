import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('all SQLite PlugorAi migrations install conversation, quota, and agent-memory constraints', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE "Document" ("id" TEXT NOT NULL PRIMARY KEY);
    CREATE TABLE "Organization" ("id" TEXT NOT NULL PRIMARY KEY);
    CREATE TABLE "User" ("id" TEXT NOT NULL PRIMARY KEY);
  `);
  for (const migration of [
    '20261231000000_plugorai_normalized_core',
    '20261231100000_plugorai_usage_counters',
    '20261231110000_plugorai_conversations',
    '20261231120000_plugorai_conversation_order',
    '20261231130000_plugorai_agent_memories',
    '20261231140000_plugorai_application_quotas',
  ]) {
    db.exec(readFileSync(path.join(backend, `prisma/migrations/${migration}/migration.sql`), 'utf8'));
  }

  const indexes = db.prepare('PRAGMA index_list("PlugorUsageCounter")').all();
  assert.equal(indexes.length, 2);
  const foreignKeys = db.prepare('PRAGMA foreign_key_list("PlugorAgentConversation")').all();
  assert.equal(foreignKeys.length, 3);
  assert.equal(db.prepare('PRAGMA foreign_key_list("PlugorAgentMemory")').all().length, 4);
  assert.equal(db.prepare('PRAGMA foreign_key_list("PlugorApplicationQuota")').all().length, 1);
  db.prepare('INSERT INTO "Organization" ("id") VALUES (?)').run('org-1');
  db.prepare('INSERT INTO "User" ("id") VALUES (?)').run('user-1');
  db.prepare('INSERT INTO "PlugorAgent" ("id", "name") VALUES (?, ?)').run('agent-1', 'Agent');
  db.prepare('INSERT INTO "PlugorAgentConversation" ("id", "principalType", "principalId", "orgId", "agentId", "userId", "title") VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run('conv-user', 'user', 'user-1', 'org-1', 'agent-1', 'user-1', 'User conversation');
  db.prepare('INSERT INTO "PlugorAgentMessage" ("id", "conversationId", "role", "content") VALUES (?, ?, ?, ?)')
    .run('message-1', 'conv-user', 'user', 'Masked text');
  db.prepare('INSERT INTO "PlugorAgentConversation" ("id", "principalType", "principalId", "orgId", "agentId", "title") VALUES (?, ?, ?, ?, ?, ?)')
    .run('conv-app', 'application', 'app-1', 'org-1', 'agent-1', 'Application conversation');
  db.prepare('DELETE FROM "User" WHERE "id" = ?').run('user-1');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM "PlugorAgentConversation" WHERE "id" = ?').get('conv-user').count, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM "PlugorAgentMessage" WHERE "id" = ?').get('message-1').count, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM "PlugorAgentConversation" WHERE "id" = ?').get('conv-app').count, 1);
  db.prepare('INSERT INTO "PlugorApplicationQuota" ("id", "orgId", "applicationId", "requestsPerMinute", "requestsPerDay", "updatedAt") VALUES (?, ?, ?, ?, ?, ?)')
    .run('quota-1', 'org-1', 'app-1', 12, 300, new Date().toISOString());
  assert.throws(() => db.prepare('INSERT INTO "PlugorApplicationQuota" ("id", "orgId", "applicationId", "requestsPerMinute", "requestsPerDay", "updatedAt") VALUES (?, ?, ?, ?, ?, ?)')
    .run('quota-2', 'org-1', 'app-1', 20, 500, new Date().toISOString()));
  db.prepare('DELETE FROM "Organization" WHERE "id" = ?').run('org-1');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM "PlugorApplicationQuota"').get().count, 0);
  db.close();
});
