import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { PrismaClient } from '../node_modules/@prisma/client/index.js';
import bcrypt from '../node_modules/bcryptjs/index.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const BACKEND = path.resolve('.');
const TMP_DIR = mkdtempSync(path.join(tmpdir(), 'tributai-http-'));
const DB_PATH = path.join(TMP_DIR, 'test.db');

// migrate
execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
  cwd: BACKEND,
  env: { ...process.env, DATABASE_URL: `file:${DB_PATH}` },
  stdio: 'ignore',
});

const prisma = new PrismaClient({ datasources: { db: { url: `file:${DB_PATH}` } } });

const ADMIN_PHONE = '5500000000001';
const USERA_PHONE = '5500000000002';
const USERB_PHONE = '5500000000003';
const PASSWORD = 'TestPass123!@#';

async function seed() {
  const hash = await bcrypt.hash(PASSWORD, 10);
  const admin = await prisma.user.create({
    data: { phone: ADMIN_PHONE, passwordHash: hash, role: 'SUPER_ADMIN', active: true, termsAcceptedVersion: '1.0', termsAcceptedAt: new Date() },
  });
  const userA = await prisma.user.create({
    data: { phone: USERA_PHONE, passwordHash: hash, role: 'USER', active: true, termsAcceptedVersion: '1.0', termsAcceptedAt: new Date() },
  });
  const userB = await prisma.user.create({
    data: { phone: USERB_PHONE, passwordHash: hash, role: 'USER', active: true, termsAcceptedVersion: '1.0', termsAcceptedAt: new Date() },
  });
  const org1 = await prisma.organization.create({ data: { name: 'Org1', slug: 'org1' } });
  const org2 = await prisma.organization.create({ data: { name: 'Org2', slug: 'org2' } });
  await prisma.membership.create({ data: { userId: userA.id, orgId: org1.id, role: 'USER', active: true } });
  await prisma.membership.create({ data: { userId: userA.id, orgId: org2.id, role: 'USER', active: true } });
  await prisma.membership.create({ data: { userId: userB.id, orgId: org2.id, role: 'USER', active: true } });
  return { admin, userA, userB, org1, org2 };
}

const seeded = await seed();

function findFreePort() {
  // try sequential ports
  for (let p = 31000; p < 31100; p++) {
    return p; // server start will fail if in use; tests handle
  }
  return 31000;
}

const PORT = findFreePort();
const server = spawn(process.execPath, ['dist/main.js'], {
  cwd: BACKEND,
  env: {
    ...process.env,
    NODE_ENV: 'test',
    PORT: String(PORT),
    HOST: '127.0.0.1',
    DATABASE_URL: `file:${DB_PATH}`,
    OLLAMA_URL: 'http://127.0.0.1:11434',
    DELETION_HMAC_KEY: 'a'.repeat(40),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverReady = false;
let serverError = '';
server.stderr.on('data', (d) => { serverError += d.toString(); });
for (let i = 0; i < 60; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/auth/me`);
    if (r.status === 401 || r.ok) { serverReady = true; break; }
  } catch {}
  await new Promise((r) => setTimeout(r, 500));
}
if (!serverReady) {
  server.kill();
  throw new Error('Server did not start: ' + serverError);
}

const BASE = `http://127.0.0.1:${PORT}`;

async function login(phone) {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, password: PASSWORD }),
  });
  const setCookie = r.headers.get('set-cookie');
  return { cookie: setCookie.split(';')[0], status: r.status };
}

async function req(method, path, cookie, body) {
  const opts = { method, headers: {} };
  if (cookie) opts.headers['Cookie'] = cookie;
  if (body) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  return fetch(`${BASE}/api${path}`, opts);
}

test('HTTP: falsificação de userId no body é ignorada (memória)', async () => {
  const { cookie } = await login(USERA_PHONE);
  const r = await req('POST', '/memory/user', cookie, { userId: seeded.userB.id, content: 'x' });
  assert.ok(r.ok);
  const data = await r.json();
  const mem = await prisma.userMemory.findUnique({ where: { id: data.id } });
  assert.equal(mem.ownerUserId, seeded.userA.id);
});

test('HTTP: usuário sem membership não acessa org', async () => {
  const { cookie } = await login(USERB_PHONE);
  const r = await req('GET', `/memory/org/${seeded.org1.id}`, cookie);
  assert.equal(r.status, 403);
});

test('HTTP: conhecimento global publicado visível a usuário comum', async () => {
  const { cookie: adminCookie } = await login(ADMIN_PHONE);
  const draft = await req('POST', '/governance/draft', adminCookie, { orgId: null, title: 'GlobalK', content: 'conteudo global' });
  const draftData = await draft.json();
  const id = draftData.id;
  await prisma.sharedKnowledge.update({ where: { id }, data: { status: 'published', publishedAt: new Date() } });
  const { cookie } = await login(USERA_PHONE);
  const r = await req('GET', '/governance/list', cookie);
  const data = await r.json();
  const found = (data || []).find((k) => k.id === id);
  assert.ok(found, 'global published knowledge should be visible');
});

test('HTTP: governança criação global por USER negada', async () => {
  const { cookie } = await login(USERA_PHONE);
  const r = await req('POST', '/governance/draft', cookie, { orgId: null, title: 'X', content: 'Y' });
  assert.equal(r.status, 403);
});

test('HTTP: exclusão de memória de terceiro é negada', async () => {
  const { cookie: cA } = await login(USERA_PHONE);
  const r = await req('POST', '/memory/user', cA, { content: 'memoria A' });
  const data = await r.json();
  const memId = data.id;
  const { cookie: cB } = await login(USERB_PHONE);
  const del = await req('DELETE', `/memory/user/${memId}`, cB);
  assert.ok(del.status === 403 || del.status === 404, `expected 403/404 got ${del.status}`);
});

test('HTTP: bootstrap em produção sem DELETION_HMAC_KEY falha', async () => {
  let failed = false;
  try {
    execFileSync(process.execPath, ['dist/main.js'], {
      cwd: BACKEND,
      env: { ...process.env, NODE_ENV: 'production', DATABASE_URL: `file:${DB_PATH}`, PORT: '31999', HOST: '127.0.0.1' },
      stdio: 'pipe',
      timeout: 15000,
    });
  } catch (e) {
    failed = true;
    const stderr = String(e.stderr || '');
    assert.ok(stderr.includes('DELETION_HMAC_KEY ausente'), 'mensagem de falha esperada');
  }
  assert.ok(failed, 'processo deveria falhar');
});

test('cleanup', async () => {
  server.kill();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});
