import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { PrismaClient } from '../node_modules/@prisma/client/index.js';
import bcrypt from '../node_modules/bcryptjs/index.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';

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
  await prisma.membership.create({ data: { userId: userB.id, orgId: org2.id, role: 'ADMIN', active: true } });

  // documents for RAG isolation
  const globalDoc = await prisma.document.create({ data: { title: 'GlobalDoc', content: 'conteudo global tributario', status: 'ready', orgId: null } });
  await prisma.chunk.create({ data: { documentId: globalDoc.id, content: 'conteudo global tributario', position: 0 } });
  const orgADoc = await prisma.document.create({ data: { title: 'OrgADoc', content: 'conteudo exclusivo orgA', status: 'ready', orgId: org1.id } });
  await prisma.chunk.create({ data: { documentId: orgADoc.id, content: 'conteudo exclusivo orgA', position: 0 } });
  const orgBDoc = await prisma.document.create({ data: { title: 'OrgBDoc', content: 'conteudo exclusivo orgB', status: 'ready', orgId: org2.id } });
  await prisma.chunk.create({ data: { documentId: orgBDoc.id, content: 'conteudo exclusivo orgB', position: 0 } });

  return { admin, userA, userB, org1, org2, globalDoc, orgADoc, orgBDoc };
}

const seeded = await seed();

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

const PORT = await findFreePort();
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
    DELETION_ENCRYPTION_KEY: 'b'.repeat(40),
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

test('HTTP: exclusão de memória de terceiro por ADMIN de org é negada (403)', async () => {
  const { cookie: cA } = await login(USERA_PHONE);
  const r = await req('POST', '/memory/user', cA, { content: 'memoria A', originOrgId: seeded.org2.id });
  const data = await r.json();
  const memId = data.id;
  // userB is ADMIN of org2 but cannot delete A's personal memory
  const { cookie: cB } = await login(USERB_PHONE);
  const del2 = await req('POST', '/deletion/request', cB, { subjectType: 'user_memory', subjectId: memId, orgId: seeded.org2.id });
  assert.equal(del2.status, 403);
  const mem = await prisma.userMemory.findUnique({ where: { id: memId } });
  assert.ok(mem, 'memory should still exist');
});

test('HTTP: RAG isolamento - conversa vinculada orgB ignora orgA no DTO', async () => {
  const { cookie } = await login(USERA_PHONE);
  // create conversation linked to org2 via chat? Use prisma directly
  const conv = await prisma.conversation.create({ data: { userId: seeded.userA.id, orgId: seeded.org2.id, title: 'conv orgB' } });
  const r = await req('POST', '/chat', cookie, { message: 'conteudo', conversationId: conv.id, orgId: seeded.org1.id });
  const data = await r.json();
  const titles = (data.sources || []).map((s) => s.title);
  assert.ok(titles.includes('OrgBDoc') || titles.includes('GlobalDoc'), 'should include orgB/global');
  assert.ok(!titles.includes('OrgADoc'), 'should not include orgA');
});

test('HTTP: RAG isolamento - conversa global somente global', async () => {
  const { cookie } = await login(USERA_PHONE);
  const conv = await prisma.conversation.create({ data: { userId: seeded.userA.id, title: 'conv global' } });
  const r = await req('POST', '/chat', cookie, { message: 'conteudo', conversationId: conv.id });
  const data = await r.json();
  const titles = (data.sources || []).map((s) => s.title);
  assert.ok(!titles.includes('OrgADoc') && !titles.includes('OrgBDoc'), 'global conv should not include org docs');
});

test('HTTP: RAG isolamento - nova conversa sem orgId somente global', async () => {
  const { cookie } = await login(USERA_PHONE);
  const r = await req('POST', '/chat', cookie, { message: 'conteudo' });
  const data = await r.json();
  const titles = (data.sources || []).map((s) => s.title);
  assert.ok(!titles.includes('OrgADoc') && !titles.includes('OrgBDoc'), 'no org should be global only');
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

test('HTTP: bootstrap em produção sem DELETION_ENCRYPTION_KEY falha', async () => {
  let failed = false;
  try {
    execFileSync(process.execPath, ['dist/main.js'], {
      cwd: BACKEND,
      env: { ...process.env, NODE_ENV: 'production', DATABASE_URL: `file:${DB_PATH}`, PORT: '31998', HOST: '127.0.0.1', DELETION_HMAC_KEY: 'a'.repeat(40) },
      stdio: 'pipe',
      timeout: 15000,
    });
  } catch (e) {
    failed = true;
    const stderr = String(e.stderr || '');
    assert.ok(stderr.includes('DELETION_ENCRYPTION_KEY ausente'), 'mensagem de falha esperada');
  }
  assert.ok(failed, 'processo deveria falhar');
});

test('cleanup', async () => {
  server.kill();
  await prisma.$disconnect();
  rmSync(TMP_DIR, { recursive: true, force: true });
});
