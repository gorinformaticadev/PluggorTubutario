import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const BACKEND = path.resolve('.');
const MODULE = './dist/prisma/prisma.service.js';

function runSelector(envOverrides) {
  const env = { ...process.env };
  // Limpa variáveis relevantes para evitar herança do ambiente do test runner.
  delete env.TRIBUTAI_DB_CLIENT;
  delete env.TRIBUTAI_PG_TEST;
  delete env.NODE_ENV;
  Object.assign(env, envOverrides);
  return spawnSync(process.execPath, ['-e', `require('${MODULE}'); console.log('SELECTOR_OK');`], {
    cwd: BACKEND,
    env,
    encoding: 'utf8',
  });
}

test('seletor: SQLite padrão carrega com NODE_ENV ausente', () => {
  const r = runSelector({});
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /SELECTOR_OK/);
});

test('seletor: SQLite padrão carrega em produção', () => {
  const r = runSelector({ NODE_ENV: 'production' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /SELECTOR_OK/);
});

test('seletor: PostgreSQL carrega com NODE_ENV=test e TRIBUTAI_PG_TEST=1', () => {
  const r = runSelector({ NODE_ENV: 'test', TRIBUTAI_DB_CLIENT: 'postgresql', TRIBUTAI_PG_TEST: '1' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /SELECTOR_OK/);
});

test('seletor: PostgreSQL recusa NODE_ENV ausente', () => {
  const r = runSelector({ TRIBUTAI_DB_CLIENT: 'postgresql', TRIBUTAI_PG_TEST: '1' });
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}\n${r.stderr}`, /NODE_ENV=test/);
});

test('seletor: PostgreSQL recusa NODE_ENV=development', () => {
  const r = runSelector({ NODE_ENV: 'development', TRIBUTAI_DB_CLIENT: 'postgresql', TRIBUTAI_PG_TEST: '1' });
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}\n${r.stderr}`, /NODE_ENV=test/);
});

test('seletor: PostgreSQL recusa NODE_ENV=staging', () => {
  const r = runSelector({ NODE_ENV: 'staging', TRIBUTAI_DB_CLIENT: 'postgresql', TRIBUTAI_PG_TEST: '1' });
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}\n${r.stderr}`, /NODE_ENV=test/);
});

test('seletor: PostgreSQL recusa NODE_ENV=production', () => {
  const r = runSelector({ NODE_ENV: 'production', TRIBUTAI_DB_CLIENT: 'postgresql', TRIBUTAI_PG_TEST: '1' });
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}\n${r.stderr}`, /NODE_ENV=test/);
});

test('seletor: PostgreSQL recusa TRIBUTAI_PG_TEST ausente', () => {
  const r = runSelector({ NODE_ENV: 'test', TRIBUTAI_DB_CLIENT: 'postgresql' });
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}\n${r.stderr}`, /TRIBUTAI_PG_TEST=1/);
});

test('seletor: PostgreSQL recusa TRIBUTAI_PG_TEST diferente de 1', () => {
  const r = runSelector({ NODE_ENV: 'test', TRIBUTAI_DB_CLIENT: 'postgresql', TRIBUTAI_PG_TEST: '0' });
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}\n${r.stderr}`, /TRIBUTAI_PG_TEST=1/);
});

test('seletor: valor inválido de TRIBUTAI_DB_CLIENT falha explicitamente', () => {
  const r = runSelector({ NODE_ENV: 'test', TRIBUTAI_DB_CLIENT: 'mysql', TRIBUTAI_PG_TEST: '1' });
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}\n${r.stderr}`, /TRIBUTAI_DB_CLIENT inválido/);
});

test('seletor: alias postgres exige as mesmas condições', () => {
  const ok = runSelector({ NODE_ENV: 'test', TRIBUTAI_DB_CLIENT: 'postgres', TRIBUTAI_PG_TEST: '1' });
  assert.equal(ok.status, 0, ok.stderr);
  const bad = runSelector({ NODE_ENV: 'production', TRIBUTAI_DB_CLIENT: 'postgres', TRIBUTAI_PG_TEST: '1' });
  assert.notEqual(bad.status, 0);
});
