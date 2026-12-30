import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import bcrypt from '../node_modules/bcryptjs/index.js';
import {
  assertSafeTestDatabase,
  assertSameServer,
  quotePgIdent,
} from './pg-test-utils.mjs';

const BACKEND = path.resolve('.');
const PROJECT_ROOT = path.resolve(BACKEND, '..');
const LEVELS = [5, 10, 20];
const ITERATIONS = 8;
const REQUEST_TIMEOUT_MS = 15000;

function envOk() {
  if (process.env.TRIBUTAI_PG_TEST !== '1') throw new Error('TRIBUTAI_PG_TEST=1 obrigatório.');
  if (process.env.NODE_ENV === 'production') throw new Error('NODE_ENV=production proibido.');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL obrigatória.');
  if (!process.env.PG_TEST_ALLOWED_HOSTS?.trim()) throw new Error('PG_TEST_ALLOWED_HOSTS obrigatória.');
  if (!process.env.PG_TEST_ADMIN_URL) throw new Error('PG_TEST_ADMIN_URL obrigatória.');
}

envOk();
const PG_URL = process.env.DATABASE_URL;
const target = assertSafeTestDatabase(PG_URL, { role: 'target' });
const admin = assertSafeTestDatabase(process.env.PG_TEST_ADMIN_URL, { role: 'admin' });
assertSameServer(target, admin);

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on('error', reject);
  });
}
async function killChild(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; resolve(); };
    child.once('exit', finish);
    try { child.kill('SIGTERM'); } catch { finish(); return; }
    setTimeout(() => { if (child.exitCode === null) try { child.kill('SIGKILL'); } catch {} finish(); }, 3000);
  });
}

function runPrisma(args, env = process.env) {
  return execFileSync(process.execPath, ['node_modules/prisma/build/index.js', ...args], {
    cwd: BACKEND,
    env: { ...env, DATABASE_URL: PG_URL },
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  });
}

function serverEnv(port) {
  const HMAC_KEY = 'a'.repeat(40);
  const ENCRYPTION_KEY = 'b'.repeat(40);
  return {
    ...process.env,
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: String(port),
    DATABASE_URL: PG_URL,
    TRIBUTAI_DB_CLIENT: 'postgresql',
    TRIBUTAI_PG_TEST: '1',
    PG_TEST_ALLOWED_HOSTS: process.env.PG_TEST_ALLOWED_HOSTS,
    OLLAMA_URL: 'http://127.0.0.1:1',
    DELETION_HMAC_KEY: HMAC_KEY,
    DELETION_ENCRYPTION_KEY: ENCRYPTION_KEY,
    DELETION_ACTIVE_KEY_VERSION: 'hmac-sha256-v1',
    DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: 'aes-256-gcm-v1',
  };
}

async function startServer(label) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const port = await findFreePort();
    const child = spawn(process.execPath, ['dist/main.js'], {
      cwd: BACKEND,
      env: serverEnv(port),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let exited = false;
    child.on('exit', () => { exited = true; });
    let ready = false;
    for (let i = 0; i < 100 && !exited; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/auth/me`);
        if (r.status === 401 || r.ok) { ready = true; break; }
      } catch {}
      await sleep(250);
    }
    if (ready) return { child, port, base: `http://127.0.0.1:${port}` };
    await killChild(child);
    await sleep(200);
  }
  throw new Error(`Instância ${label} não iniciou.`);
}

async function fetchTimed(url, opts) {
  const started = performance.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal });
    const latency = performance.now() - started;
    return { res, latency, error: null, timeout: false };
  } catch (e) {
    const latency = performance.now() - started;
    const isTimeout = e?.name === 'AbortError';
    return { res: null, latency, error: e, timeout: isTimeout };
  } finally {
    clearTimeout(timeout);
  }
}

function processMemoryMb(pid) {
  // Linux: /proc
  try {
    const statm = fs.readFileSync(`/proc/${pid}/statm`, 'utf8').trim().split(/\s+/);
    const pages = Number(statm[1]); // resident
    return Math.round((pages * 4096) / 1024 / 1024);
  } catch {}
  // Windows: PowerShell
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${pid}).WorkingSet64`], { encoding: 'utf8' });
    return Math.round(Number(out.trim()) / 1024 / 1024);
  } catch {}
  return null;
}

async function pgConnections(prisma) {
  try {
    const rows = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS c FROM pg_stat_activity WHERE datname = current_database()`);
    return Number(rows[0].c);
  } catch {
    return null;
  }
}

// ---- setup DB ----
const { PrismaClient } = await import('../generated/postgresql/index.js');
const adminClient = new PrismaClient({ datasources: { db: { url: admin.raw } } });
await adminClient.$connect();
try {
  const reTarget = assertSafeTestDatabase(PG_URL, { role: 'target' });
  const reAdmin = assertSafeTestDatabase(process.env.PG_TEST_ADMIN_URL, { role: 'admin' });
  assertSameServer(reTarget, reAdmin);
  await adminClient.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${quotePgIdent(reTarget.database)} WITH (FORCE)`);
  if (reTarget.username) {
    await adminClient.$executeRawUnsafe(`CREATE DATABASE ${quotePgIdent(reTarget.database)} OWNER ${quotePgIdent(reTarget.username)}`);
  } else {
    await adminClient.$executeRawUnsafe(`CREATE DATABASE ${quotePgIdent(reTarget.database)}`);
  }
} finally {
  await adminClient.$disconnect();
}
runPrisma(['migrate', 'deploy', '--schema', 'prisma/postgresql/schema.prisma']);

const prisma = new PrismaClient({ datasources: { db: { url: PG_URL } } });
await prisma.$connect();

const PASSWORD = 'TestPass123!@#';
const passwordHash = await bcrypt.hash(PASSWORD, 10);

// Seed admin + users
const adminUser = await prisma.user.create({ data: { passwordHash, role: 'SUPER_ADMIN', active: true, phone: '5511900000001', termsAcceptedVersion: '1.0', termsAcceptedAt: new Date() } });
const userIds = [];
for (let i = 0; i < 25; i++) {
  const u = await prisma.user.create({ data: { passwordHash, role: 'USER', active: true, phone: `55119${String(100000 + i).padStart(6, '0')}`, termsAcceptedVersion: '1.0', termsAcceptedAt: new Date() } });
  userIds.push(u.id);
}

// Start instances
const A = await startServer('A');
const B = await startServer('B');
const baseA = A.base;
const baseB = B.base;

async function login(base, phone) {
  const r = await fetchTimed(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, password: PASSWORD }),
  });
  if (!r.res || r.res.status !== 200) return null;
  const setCookie = r.res.headers.get('set-cookie');
  return setCookie ? setCookie.split(';')[0] : null;
}

const allResults = [];

for (const level of LEVELS) {
  const users = userIds.slice(0, level);
  const phones = users.map((_, i) => `55119${String(100000 + i).padStart(6, '0')}`);
  // login all users (half on A, half on B)
  const sessions = [];
  for (let i = 0; i < users.length; i++) {
    const base = i % 2 === 0 ? baseA : baseB;
    const cookie = await login(base, phones[i]);
    sessions.push({ userId: users[i], phone: phones[i], cookie, base });
  }

  const beforeMemA = processMemoryMb(A.child.pid);
  const beforeMemB = processMemoryMb(B.child.pid);
  const beforeConn = await pgConnections(prisma);

  const metrics = {
    level,
    iterations: ITERATIONS,
    total: 0,
    success: 0,
    httpErrors: 0,
    internalErrors: 0,
    timeouts: 0,
    latencies: [],
  };

  async function worker(session) {
    const createdMemoryIds = [];
    for (let it = 0; it < ITERATIONS; it++) {
      // 1. auth me
      {
        const base = Math.random() < 0.5 ? baseA : baseB;
        const r = await fetchTimed(`${base}/api/auth/me`, { headers: session.cookie ? { Cookie: session.cookie } : {} });
        metrics.total++;
        if (r.timeout) metrics.timeouts++;
        else if (r.res && r.res.status >= 500) metrics.internalErrors++;
        else if (r.res && r.res.status >= 400) metrics.httpErrors++;
        else if (r.res && r.res.ok) metrics.success++;
        metrics.latencies.push(r.latency);
      }
      // 2. create memory
      {
        const base = Math.random() < 0.5 ? baseA : baseB;
        const r = await fetchTimed(`${base}/api/memory/user`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(session.cookie ? { Cookie: session.cookie } : {}) },
          body: JSON.stringify({ content: `carga u${session.userId} i${it}` }),
        });
        metrics.total++;
        if (r.timeout) metrics.timeouts++;
        else if (r.res && r.res.status >= 500) metrics.internalErrors++;
        else if (r.res && r.res.status >= 400) metrics.httpErrors++;
        else if (r.res && r.res.ok) {
          metrics.success++;
          try { const b = await r.res.json(); if (b?.id) createdMemoryIds.push(b.id); } catch {}
        }
        metrics.latencies.push(r.latency);
      }
      // 3. list memory
      {
        const base = Math.random() < 0.5 ? baseA : baseB;
        const r = await fetchTimed(`${base}/api/memory/user`, { headers: session.cookie ? { Cookie: session.cookie } : {} });
        metrics.total++;
        if (r.timeout) metrics.timeouts++;
        else if (r.res && r.res.status >= 500) metrics.internalErrors++;
        else if (r.res && r.res.status >= 400) metrics.httpErrors++;
        else if (r.res && r.res.ok) metrics.success++;
        metrics.latencies.push(r.latency);
      }
      // 4. update last created memory
      if (createdMemoryIds.length > 0) {
        const memId = createdMemoryIds[createdMemoryIds.length - 1];
        const base = Math.random() < 0.5 ? baseA : baseB;
        const r = await fetchTimed(`${base}/api/memory/user/${memId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...(session.cookie ? { Cookie: session.cookie } : {}) },
          body: JSON.stringify({ content: `carga atualizada ${it}` }),
        });
        metrics.total++;
        if (r.timeout) metrics.timeouts++;
        else if (r.res && r.res.status >= 500) metrics.internalErrors++;
        else if (r.res && r.res.status >= 400) metrics.httpErrors++;
        else if (r.res && r.res.ok) metrics.success++;
        metrics.latencies.push(r.latency);
      }
    }
  }

  const startedAt = Date.now();
  await Promise.all(sessions.map((s) => worker(s)));
  const elapsedMs = Date.now() - startedAt;

  const afterMemA = processMemoryMb(A.child.pid);
  const afterMemB = processMemoryMb(B.child.pid);
  const afterConn = await pgConnections(prisma);

  const lat = metrics.latencies.slice().sort((a, b) => a - b);
  const avg = lat.reduce((a, b) => a + b, 0) / lat.length;
  const p = (q) => lat[Math.min(lat.length - 1, Math.floor(lat.length * q))];
  const summary = {
    level,
    users: level,
    iterations: ITERATIONS,
    elapsedMs,
    total: metrics.total,
    success: metrics.success,
    httpErrors: metrics.httpErrors,
    internalErrors: metrics.internalErrors,
    timeouts: metrics.timeouts,
    avgLatencyMs: Math.round(avg),
    p50Ms: Math.round(p(0.5)),
    p95Ms: Math.round(p(0.95)),
    p99Ms: Math.round(p(0.99)),
    minMs: Math.round(lat[0]),
    maxMs: Math.round(lat[lat.length - 1]),
    memoryBeforeMb: { A: beforeMemA, B: beforeMemB },
    memoryAfterMb: { A: afterMemA, B: afterMemB },
    pgConnectionsBefore: beforeConn,
    pgConnectionsAfter: afterConn,
  };
  allResults.push(summary);
  console.log(JSON.stringify(summary, null, 2));
}

// Kill instance A and check B
await killChild(A.child);
const healthAfterKill = await fetchTimed(`${baseB}/api/health`, { method: 'GET' });
const killResult = {
  instanceKilled: 'A',
  instanceBHealthStatus: healthAfterKill.res ? healthAfterKill.res.status : null,
  instanceBHealthOk: !!healthAfterKill.res && healthAfterKill.res.ok,
};
console.log(JSON.stringify(killResult, null, 2));
allResults.push({ killResult });

// cleanup
await killChild(B.child);
if (prisma) await prisma.$disconnect();
try {
  const adminClient2 = new PrismaClient({ datasources: { db: { url: admin.raw } } });
  await adminClient2.$connect();
  await adminClient2.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${quotePgIdent(target.database)} WITH (FORCE)`);
  await adminClient2.$disconnect();
} catch (e) {
  console.error('Cleanup falhou:', e?.message);
}

const reportPath = path.join(PROJECT_ROOT, 'relatorios', 'tributai', '09.4-carga-resultados.json');
try {
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify({ generatedAt: new Date().toISOString(), levels: allResults }, null, 2));
} catch (e) {
  console.error('Não foi possível salvar JSON:', e?.message);
}
console.log('LOAD_TEST_DONE');
process.exit(0);
