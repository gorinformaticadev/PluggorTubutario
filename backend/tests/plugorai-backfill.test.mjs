import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const databaseName = `.plugorai-backfill-${process.pid}-${randomUUID()}.db`;
const databasePath = path.join(backend, 'prisma', databaseName);
const databaseUrl = `file:./${databaseName}`;

function invokeBackfill(apply = false) {
  return spawnSync(process.execPath, [
    'scripts/backfill-plugorai.mjs',
    ...(apply ? ['--apply'] : []),
  ], {
    cwd: backend,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
}

function rows(db, table) {
  return db.prepare(`SELECT * FROM "${table}"`).all();
}

test('backfill is read-only by default and safely repeatable when applied', (t) => {
  const db = new DatabaseSync(databasePath);
  t.after(() => {
    db.close();
    rmSync(databasePath, { force: true });
  });

  db.exec(`
    CREATE TABLE "Document" ("id" TEXT NOT NULL PRIMARY KEY, "orgId" TEXT);
    CREATE TABLE "Setting" ("key" TEXT NOT NULL PRIMARY KEY, "value" TEXT NOT NULL, "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);
  `);
  db.exec(readFileSync(path.join(backend, 'prisma/migrations/20261231000000_plugorai_normalized_core/migration.sql'), 'utf8'));

  const values = [
    ['plugorai:agent:sales', JSON.stringify({
      id: 'sales', name: 'Sales', description: 'Sales assistant', enabled: true,
      knowledgeScopes: ['organization'], allowedTools: ['knowledge_search'],
      allowWebSearch: false, requireCitations: true,
    })],
    ['plugorai:grant:user:org-1:sales:user-1', JSON.stringify({
      principalType: 'user', principalId: 'user-1', orgId: 'org-1', agentId: 'sales',
      actions: ['chat'], active: false,
    })],
    ['plugorai:credential:credential-1', JSON.stringify({
      id: 'credential-1', applicationId: 'app-1', orgId: 'org-1',
      secretHash: `${'a'.repeat(32)}:${'b'.repeat(64)}`, active: false,
      expiresAt: '2027-01-31T00:00:00.000Z',
    })],
    ['plugorai:knowledge:org-1:sales:document-1', 'disabled'],
    ['plugorai:agent:broken', '{'],
  ];
  const insertSetting = db.prepare('INSERT INTO "Setting" ("key", "value") VALUES (?, ?)');
  for (const [key, value] of values) insertSetting.run(key, value);
  db.prepare('INSERT INTO "Document" ("id", "orgId") VALUES (?, ?)').run('document-1', 'org-1');

  const dryRun = invokeBackfill();
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.match(dryRun.stdout, /"mode":"dry-run"/);
  assert.equal(rows(db, 'PlugorAgent').length, 0);
  assert.equal(rows(db, 'PlugorAgentGrant').length, 0);
  assert.equal(rows(db, 'PlugorApplicationCredential').length, 0);
  assert.equal(rows(db, 'PlugorAgentDocument').length, 0);

  const apply = invokeBackfill(true);
  assert.equal(apply.status, 0, apply.stderr);
  const agents = rows(db, 'PlugorAgent');
  assert.deepEqual(agents.map((agent) => agent.id).sort(), ['sales', 'tributai']);
  assert.equal(rows(db, 'PlugorAgentGrant')[0].active, 0);
  assert.equal(rows(db, 'PlugorApplicationCredential')[0].active, 0);
  assert.equal(rows(db, 'PlugorAgentDocument')[0].enabled, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM "Setting"').get().count, values.length);

  const repeatedApply = invokeBackfill(true);
  assert.equal(repeatedApply.status, 0, repeatedApply.stderr);
  assert.equal(rows(db, 'PlugorAgent').length, 2);
  assert.equal(rows(db, 'PlugorAgentGrant').length, 1);
  assert.equal(rows(db, 'PlugorApplicationCredential').length, 1);
  assert.equal(rows(db, 'PlugorAgentDocument').length, 1);
});
