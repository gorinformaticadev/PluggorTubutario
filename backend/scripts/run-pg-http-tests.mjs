import { spawnSync } from 'node:child_process';
import path from 'node:path';
import {
  assertSafeTestDatabase,
  assertSameServer,
} from './pg-test-utils.mjs';

const BACKEND = path.resolve('.');
// Quantidade esperada de testes HTTP multi-instância. Fixada deliberadamente:
// não pode ser reduzida por variável de ambiente. Altere apenas com mudança documentada.
const MIN_HTTP_TESTS = 25;

if (process.env.TRIBUTAI_PG_TEST !== '1') {
  console.error('ERRO: TRIBUTAI_PG_TEST=1 é obrigatório para executar a homologação HTTP PostgreSQL.');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production') {
  console.error('ERRO: NODE_ENV=production não pode executar homologação HTTP PostgreSQL.');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('ERRO: DATABASE_URL é obrigatória para executar a homologação HTTP PostgreSQL.');
  process.exit(1);
}
if (!process.env.PG_TEST_ALLOWED_HOSTS || !process.env.PG_TEST_ALLOWED_HOSTS.trim()) {
  console.error('ERRO: PG_TEST_ALLOWED_HOSTS é obrigatória para autorizar o servidor de testes PostgreSQL.');
  process.exit(1);
}
if (!process.env.PG_TEST_ADMIN_URL) {
  console.error('ERRO: PG_TEST_ADMIN_URL é obrigatória para recriar o banco isolado da homologação HTTP.');
  process.exit(1);
}

try {
  const target = assertSafeTestDatabase(process.env.DATABASE_URL, { role: 'target' });
  const admin = assertSafeTestDatabase(process.env.PG_TEST_ADMIN_URL, { role: 'admin' });
  assertSameServer(target, admin);
} catch (e) {
  console.error(`ERRO: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', 'tests/stage09.http.postgresql.test.mjs'], {
  cwd: BACKEND,
  env: {
    ...process.env,
    NODE_ENV: 'test',
    TRIBUTAI_DB_CLIENT: 'postgresql',
  },
  encoding: 'utf8',
  maxBuffer: 40 * 1024 * 1024,
});

if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);

if (result.error) {
  console.error(`ERRO ao iniciar a homologação HTTP PostgreSQL: ${result.error.message}`);
  process.exit(1);
}

const text = `${result.stdout || ''}\n${result.stderr || ''}`;
const pick = (label) => {
  // O reporter "spec" usa "ℹ pass N"; em CI o Node pode usar TAP ("# pass N").
  const m = text.match(new RegExp(`(?:ℹ|#)\\s*${label}\\s+(\\d+)`));
  return m ? Number(m[1]) : null;
};
const pass = pick('pass');
const fail = pick('fail');
const skipped = pick('skipped');

if (result.status !== 0) {
  console.error(`ERRO: a homologação HTTP PostgreSQL terminou com código ${result.status}.`);
  process.exit(result.status ?? 1);
}
if (skipped === null || skipped > 0) {
  console.error(`ERRO: testes HTTP PostgreSQL foram ignorados (skipped=${skipped}). A execução não é aceita.`);
  process.exit(1);
}
if (fail === null || fail > 0) {
  console.error(`ERRO: houve falha nos testes HTTP PostgreSQL (fail=${fail}).`);
  process.exit(1);
}
if (pass === null || pass < MIN_HTTP_TESTS) {
  console.error(`ERRO: esperado ao menos ${MIN_HTTP_TESTS} testes HTTP PostgreSQL aprovados, mas pass=${pass}.`);
  process.exit(1);
}

console.log(`OK: ${pass} testes HTTP PostgreSQL multi-instância executados e aprovados (skipped=${skipped}, fail=${fail}).`);
