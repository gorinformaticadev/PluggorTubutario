import { spawnSync } from 'node:child_process';
import path from 'node:path';

const BACKEND = path.resolve('.');
const MIN_PG_TESTS = Number(process.env.PG_MIN_TESTS || 20);

if (process.env.TRIBUTAI_PG_TEST !== '1') {
  console.error('ERRO: TRIBUTAI_PG_TEST=1 é obrigatório para executar a suíte PostgreSQL.');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('ERRO: DATABASE_URL é obrigatória para executar a suíte PostgreSQL.');
  process.exit(1);
}
if (!process.env.PG_TEST_ALLOWED_HOSTS || !process.env.PG_TEST_ALLOWED_HOSTS.trim()) {
  console.error('ERRO: PG_TEST_ALLOWED_HOSTS é obrigatória para autorizar o servidor de testes PostgreSQL.');
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', 'tests/stage09.postgresql.test.mjs'], {
  cwd: BACKEND,
  env: process.env,
  encoding: 'utf8',
  maxBuffer: 20 * 1024 * 1024,
});

if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);

if (result.error) {
  console.error(`ERRO ao iniciar a suíte PostgreSQL: ${result.error.message}`);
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
  console.error(`ERRO: a suíte PostgreSQL terminou com código ${result.status}.`);
  process.exit(result.status ?? 1);
}
if (skipped === null || skipped > 0) {
  console.error(`ERRO: testes PostgreSQL foram ignorados (skipped=${skipped}). A execução não é aceita.`);
  process.exit(1);
}
if (fail === null || fail > 0) {
  console.error(`ERRO: houve falha nos testes PostgreSQL (fail=${fail}).`);
  process.exit(1);
}
if (pass === null || pass < MIN_PG_TESTS) {
  console.error(`ERRO: esperado ao menos ${MIN_PG_TESTS} testes PostgreSQL aprovados, mas pass=${pass}.`);
  process.exit(1);
}

console.log(`OK: ${pass} testes PostgreSQL executados e aprovados (skipped=${skipped}, fail=${fail}).`);
