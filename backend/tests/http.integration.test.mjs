import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { PrismaClient } from '../node_modules/@prisma/client/index.js';
import bcrypt from '../node_modules/bcryptjs/index.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash, createHmac, createCipheriv, randomBytes } from 'node:crypto';
import path from 'node:path';
import { createServer } from 'node:net';

const BACKEND = path.resolve('.');
const PASSWORD = 'TestPass123!@#';
const ADMIN_PHONE = '5500000000001';
const ADMIN2_PHONE = '5500000000009';
const USERA_PHONE = '5500000000002';
const USERB_PHONE = '5500000000003';
const USERD_PHONE = '5500000000004';

const HMAC_KEY = 'a'.repeat(40);
const ENCRYPTION_KEY = 'b'.repeat(40);
const HMAC_VERSION = 'hmac-sha256-v1';
const ENCRYPTION_VERSION = 'aes-256-gcm-v1';

let TMP_DIR = '';
let DB_PATH = '';
let prisma = null;
let server = null;
let PORT = 0;
let BASE = '';
let seeded = null;
let serverError = '';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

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
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    child.once('exit', finish);
    try {
      child.kill('SIGTERM');
    } catch {
      finish();
      return;
    }
    setTimeout(() => {
      if (child.exitCode === null) {
        try {
          child.kill('SIGKILL');
        } catch {}
      }
      finish();
    }, 3000);
  });
}

async function startServer() {
  let lastError = '';
  for (let attempt = 0; attempt < 6; attempt++) {
    const port = await findFreePort();
    const child = spawn(process.execPath, ['dist/main.js'], {
      cwd: BACKEND,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        PORT: String(port),
        HOST: '127.0.0.1',
        DATABASE_URL: `file:${DB_PATH}`,
        OLLAMA_URL: 'http://127.0.0.1:11434',
        DELETION_HMAC_KEY: HMAC_KEY,
        DELETION_ENCRYPTION_KEY: ENCRYPTION_KEY,
        DELETION_ACTIVE_KEY_VERSION: HMAC_VERSION,
        DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: ENCRYPTION_VERSION,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let exited = false;
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('exit', () => {
      exited = true;
    });
    let ready = false;
    for (let i = 0; i < 80 && !exited; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/auth/me`);
        if (r.status === 401 || r.ok) {
          ready = true;
          break;
        }
      } catch {}
      await sleep(250);
    }
    if (ready) {
      serverError = stderr;
      return { child, port };
    }
    lastError = stderr;
    await killChild(child);
    await sleep(150);
  }
  throw new Error('Server did not start: ' + lastError);
}

async function seed() {
  const hash = await bcrypt.hash(PASSWORD, 10);
  const baseUser = {
    passwordHash: hash,
    role: 'USER',
    active: true,
    termsAcceptedVersion: '1.0',
    termsAcceptedAt: new Date(),
  };
  const admin = await prisma.user.create({ data: { ...baseUser, phone: ADMIN_PHONE, role: 'SUPER_ADMIN' } });
  const admin2 = await prisma.user.create({ data: { ...baseUser, phone: ADMIN2_PHONE, role: 'SUPER_ADMIN' } });
  const userA = await prisma.user.create({ data: { ...baseUser, phone: USERA_PHONE } });
  const userB = await prisma.user.create({ data: { ...baseUser, phone: USERB_PHONE } });
  const userD = await prisma.user.create({ data: { ...baseUser, phone: USERD_PHONE } });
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

  return { admin, admin2, userA, userB, userD, org1, org2, globalDoc, orgADoc, orgBDoc };
}

before(async () => {
  TMP_DIR = mkdtempSync(path.join(tmpdir(), 'tributai-http-'));
  DB_PATH = path.join(TMP_DIR, 'test.db');
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: `file:${DB_PATH}` },
    stdio: 'ignore',
  });
  prisma = new PrismaClient({ datasources: { db: { url: `file:${DB_PATH}` } } });
  seeded = await seed();
  const started = await startServer();
  server = started.child;
  PORT = started.port;
  BASE = `http://127.0.0.1:${PORT}`;
});

after(async () => {
  if (server) await killChild(server);
  if (prisma) {
    try {
      await prisma.$disconnect();
    } catch {}
  }
  if (TMP_DIR) {
    try {
      rmSync(TMP_DIR, { recursive: true, force: true });
    } catch {}
  }
});

process.on('exit', () => {
  if (server && server.exitCode === null) {
    try {
      server.kill('SIGKILL');
    } catch {}
  }
  if (TMP_DIR) {
    try {
      rmSync(TMP_DIR, { recursive: true, force: true });
    } catch {}
  }
});

const cookieCache = new Map();

async function fetchWithRetry(url, opts) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fetch(url, opts);
    } catch (e) {
      lastErr = e;
      // Reset transitório de conexão keep-alive: repetir a requisição.
      if (!['ECONNRESET', 'UND_ERR_SOCKET'].includes(e?.cause?.code)) throw e;
      await sleep(100);
    }
  }
  throw lastErr;
}

async function login(phone) {
  if (cookieCache.has(phone)) {
    return { cookie: cookieCache.get(phone), status: 200 };
  }
  const r = await fetchWithRetry(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, password: PASSWORD }),
  });
  assert.equal(r.status, 200, `login falhou para ${phone}`);
  const setCookie = r.headers.get('set-cookie');
  const cookie = setCookie.split(';')[0];
  cookieCache.set(phone, cookie);
  return { cookie, status: r.status };
}

async function req(method, p, cookie, body) {
  const opts = { method, headers: {} };
  if (cookie) opts.headers['Cookie'] = cookie;
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  return fetchWithRetry(`${BASE}/api${p}`, opts);
}

async function createFailDeleteTrigger(name, table, id) {
  const safeId = String(id).replace(/'/g, "''");
  await prisma.$executeRawUnsafe(
    `CREATE TRIGGER "${name}" BEFORE DELETE ON "${table}" WHEN old.id = '${safeId}' BEGIN SELECT RAISE(ABORT, 'fault injected for test'); END;`,
  );
}

async function dropTrigger(name) {
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${name}"`);
}

function hmacSubject(subjectType, subjectId) {
  return createHmac('sha256', HMAC_KEY).update(`${subjectType}:${subjectId}`).digest('hex');
}

function encryptSubject(subjectId) {
  const iv = randomBytes(12);
  const key = createHash('sha256').update(ENCRYPTION_KEY).digest();
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(subjectId, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ct]).toString('base64');
}

function cleanBootstrapEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (k.startsWith('DELETION_')) delete env[k];
  }
  delete env.DATABASE_URL;
  return {
    ...env,
    NODE_ENV: 'production',
    DATABASE_URL: `file:${DB_PATH}`,
    HOST: '127.0.0.1',
    ...extra,
  };
}

async function expectBootstrapFail(extra, expected) {
  const port = await findFreePort();
  const res = spawnSync(process.execPath, ['dist/main.js'], {
    cwd: BACKEND,
    env: cleanBootstrapEnv({ PORT: String(port), ...extra }),
    encoding: 'utf8',
    timeout: 20000,
    killSignal: 'SIGKILL',
  });
  assert.notEqual(res.status, 0, 'processo deveria falhar');
  assert.ok(String(res.stderr || '').includes(expected), `mensagem esperada: ${expected}; stderr=${res.stderr}`);
}

// ===================== SEGURANÇA / RAG (ETAPA 05.4) =====================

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

test('HTTP: conhecimento global: fluxo real draft→submit→approve→publish e visível a usuário comum', async () => {
  const { cookie: adminCookie } = await login(ADMIN_PHONE);
  const { cookie: admin2Cookie } = await login(ADMIN2_PHONE);
  const draft = await req('POST', '/governance/draft', adminCookie, { orgId: null, title: 'GlobalK', content: 'conteudo global' });
  assert.equal(draft.status, 201);
  const { id } = await draft.json();
  const submit = await req('POST', `/governance/submit/${id}`, adminCookie);
  assert.equal(submit.status, 201);
  const approve = await req('POST', `/governance/approve/${id}`, admin2Cookie);
  assert.equal(approve.status, 201);
  const publish = await req('POST', `/governance/publish/${id}`, adminCookie);
  assert.equal(publish.status, 201);
  const { cookie } = await login(USERA_PHONE);
  const r = await req('GET', '/governance/list', cookie);
  assert.equal(r.status, 200);
  const data = await r.json();
  const found = (data || []).find((k) => k.id === id);
  assert.ok(found, 'global published knowledge should be visible');
  assert.equal(found.status, 'published');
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
  const { cookie: cB } = await login(USERB_PHONE);
  const del2 = await req('POST', '/deletion/request', cB, { subjectType: 'user_memory', subjectId: memId, orgId: seeded.org2.id });
  assert.equal(del2.status, 403);
  const mem = await prisma.userMemory.findUnique({ where: { id: memId } });
  assert.ok(mem, 'memory should still exist');
});

test('HTTP: RAG isolamento - conversa vinculada orgB ignora orgA no DTO', async () => {
  const { cookie } = await login(USERA_PHONE);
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
  await expectBootstrapFail({ DELETION_ENCRYPTION_KEY: ENCRYPTION_KEY }, 'DELETION_HMAC_KEY ausente');
});

test('HTTP: bootstrap em produção sem DELETION_ENCRYPTION_KEY falha', async () => {
  await expectBootstrapFail({ DELETION_HMAC_KEY: HMAC_KEY }, 'DELETION_ENCRYPTION_KEY ausente');
});

// ===================== EXCLUSÃO (ETAPA 05.5) =====================

test('HTTP exclusão: proprietário USER reprocessa memória pessoal vinculada à org; ADMIN da org e terceiro não; SUPER_ADMIN atua', async () => {
  const { cookie: ownerCookie } = await login(USERA_PHONE);
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);
  const { cookie: adminGlobalCookie } = await login(ADMIN_PHONE);
  const { cookie: outsiderCookie } = await login(USERD_PHONE);

  const memRes = await req('POST', '/memory/user', ownerCookie, { content: 'memoria pessoal org2', originOrgId: seeded.org2.id });
  assert.equal(memRes.status, 201);
  const { id: memId } = await memRes.json();
  const trigger = `trg_del_owner_${memId}`;
  try {
    await createFailDeleteTrigger(trigger, 'UserMemory', memId);
    const delRes = await req('POST', '/deletion/request', ownerCookie, {
      subjectType: 'user_memory',
      subjectId: memId,
      orgId: seeded.org2.id,
      reason: 'teste retry',
    });
    assert.equal(delRes.status, 201);
    const deletion = await delRes.json();
    assert.equal(deletion.status, 'failed');
    assert.equal(deletion.attempts, 1);
    assert.ok(deletion.lastError, 'lastError deve ser registrado');
    assert.ok(await prisma.userMemory.findUnique({ where: { id: memId } }), 'memória deve permanecer após falha');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 0);

    // ADMIN da organização não pode reprocessar memória pessoal de terceiro
    const adminProcess = await req('POST', `/deletion/requests/${deletion.id}/process`, adminOrgCookie);
    assert.equal(adminProcess.status, 403);
    const stillFailed = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });
    assert.equal(stillFailed.status, 'failed');

    // Terceiro sem vínculo não consulta detalhes
    const outsiderDetail = await req('GET', `/deletion/requests/${deletion.id}`, outsiderCookie);
    assert.equal(outsiderDetail.status, 403);
    const adminDetail = await req('GET', `/deletion/requests/${deletion.id}`, adminOrgCookie);
    assert.equal(adminDetail.status, 403);

    await dropTrigger(trigger);
    // SUPER_ADMIN pode atuar conforme política explícita de administração global
    const globalProcess = await req('POST', `/deletion/requests/${deletion.id}/process`, adminGlobalCookie);
    assert.ok(globalProcess.ok, `SUPER_ADMIN deveria reprocessar, status=${globalProcess.status}`);
    const completed = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });
    assert.equal(completed.status, 'completed');
    assert.equal(completed.lastError, null);
    assert.ok(completed.attempts >= 2);
    assert.equal(await prisma.userMemory.count({ where: { id: memId } }), 0);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 1);

    // Idempotência: segundo processamento não duplica tombstone
    const again = await req('POST', `/deletion/requests/${deletion.id}/process`, ownerCookie);
    assert.ok(again.ok);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 1);
  } finally {
    await dropTrigger(trigger);
  }
});

test('HTTP exclusão: proprietário USER reprocessa após falha e conclui com tombstone único', async () => {
  const { cookie: ownerCookie } = await login(USERA_PHONE);
  const memRes = await req('POST', '/memory/user', ownerCookie, { content: 'memoria pessoal retry', originOrgId: seeded.org2.id });
  const { id: memId } = await memRes.json();
  const trigger = `trg_del_retry_${memId}`;
  try {
    await createFailDeleteTrigger(trigger, 'UserMemory', memId);
    const delRes = await req('POST', '/deletion/request', ownerCookie, { subjectType: 'user_memory', subjectId: memId });
    const deletion = await delRes.json();
    assert.equal(deletion.status, 'failed');
    assert.equal(deletion.attempts, 1);
    assert.ok(deletion.lastError);

    await dropTrigger(trigger);
    const retry = await req('POST', `/deletion/requests/${deletion.id}/process`, ownerCookie);
    assert.ok(retry.ok, `owner deveria reprocessar, status=${retry.status}`);
    const body = await retry.json();
    assert.equal(body.status, 'completed');
    assert.equal(body.lastError, null);
    assert.equal(body.attempts, 2);
    assert.equal(await prisma.userMemory.count({ where: { id: memId } }), 0);
    const tombstones = await prisma.deletionTombstone.findMany({ where: { deletionRequestId: deletion.id } });
    assert.equal(tombstones.length, 1);
    assert.equal(tombstones[0].subjectType, 'user_memory');
  } finally {
    await dropTrigger(trigger);
  }
});

test('HTTP exclusão: memória organizacional exige ADMIN e membership ativa; orgId divergente negado', async () => {
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);
  const createRes = await req('POST', `/memory/org/${seeded.org2.id}`, adminOrgCookie, { content: 'memoria org2' });
  assert.equal(createRes.status, 201);
  const { id: orgMemId } = await createRes.json();

  // orgId divergente do recurso real
  const mismatch = await req('POST', '/deletion/request', adminOrgCookie, {
    subjectType: 'org_memory',
    subjectId: orgMemId,
    orgId: seeded.org1.id,
  });
  assert.equal(mismatch.status, 403);

  // membership revogada impede operação organizacional
  await prisma.membership.update({
    where: { userId_orgId: { userId: seeded.userB.id, orgId: seeded.org2.id } },
    data: { active: false },
  });
  try {
    const revoked = await req('POST', '/deletion/request', adminOrgCookie, {
      subjectType: 'org_memory',
      subjectId: orgMemId,
      orgId: seeded.org2.id,
    });
    assert.equal(revoked.status, 403);
    assert.ok(await prisma.organizationMemory.findUnique({ where: { id: orgMemId } }));
  } finally {
    await prisma.membership.update({
      where: { userId_orgId: { userId: seeded.userB.id, orgId: seeded.org2.id } },
      data: { active: true },
    });
  }

  const ok = await req('POST', '/deletion/request', adminOrgCookie, {
    subjectType: 'org_memory',
    subjectId: orgMemId,
    orgId: seeded.org2.id,
  });
  assert.equal(ok.status, 201);
  const deletion = await ok.json();
  assert.equal(deletion.status, 'completed');
  assert.equal(await prisma.organizationMemory.count({ where: { id: orgMemId } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 1);
});

test('HTTP exclusão: conversation e document respeitam propriedade e escopo organizacional', async () => {
  const { cookie: userCookie } = await login(USERA_PHONE);
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);
  const { cookie: outsiderCookie } = await login(USERD_PHONE);

  const conv = await prisma.conversation.create({ data: { userId: seeded.userA.id, orgId: seeded.org2.id, title: 'conv del' } });
  await prisma.message.create({ data: { conversationId: conv.id, role: 'user', content: 'oi' } });
  assert.equal((await req('POST', '/deletion/request', outsiderCookie, { subjectType: 'conversation', subjectId: conv.id, orgId: seeded.org2.id })).status, 403);
  const convDelRes = await req('POST', '/deletion/request', userCookie, { subjectType: 'conversation', subjectId: conv.id });
  assert.equal(convDelRes.status, 201);
  const convDel = await convDelRes.json();
  assert.equal(convDel.status, 'completed');
  assert.equal(convDel.orgId, seeded.org2.id, 'orgId deve ser inferido do recurso real');
  assert.equal(await prisma.conversation.count({ where: { id: conv.id } }), 0);
  assert.equal(await prisma.message.count({ where: { conversationId: conv.id } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: convDel.id } }), 1);

  const doc = await prisma.document.create({ data: { title: 'DocDel', content: 'x', status: 'ready', orgId: seeded.org2.id } });
  await prisma.chunk.create({ data: { documentId: doc.id, content: 'x', position: 0 } });
  assert.equal((await req('POST', '/deletion/request', userCookie, { subjectType: 'document', subjectId: doc.id, orgId: seeded.org2.id })).status, 403);
  const docDelRes = await req('POST', '/deletion/request', adminOrgCookie, { subjectType: 'document', subjectId: doc.id });
  assert.equal(docDelRes.status, 201);
  const docDel = await docDelRes.json();
  assert.equal(docDel.status, 'completed');
  assert.equal(docDel.orgId, seeded.org2.id);
  assert.equal(await prisma.document.count({ where: { id: doc.id } }), 0);
  assert.equal(await prisma.chunk.count({ where: { documentId: doc.id } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: docDel.id } }), 1);
});

test('HTTP exclusão: processamento concorrente produz um único tombstone', async () => {
  const { cookie: ownerCookie } = await login(USERA_PHONE);
  const memRes = await req('POST', '/memory/user', ownerCookie, { content: 'memoria concorrente' });
  const { id: memId } = await memRes.json();
  const trigger = `trg_del_conc_${memId}`;
  try {
    await createFailDeleteTrigger(trigger, 'UserMemory', memId);
    const delRes = await req('POST', '/deletion/request', ownerCookie, { subjectType: 'user_memory', subjectId: memId });
    const deletion = await delRes.json();
    assert.equal(deletion.status, 'failed');
    await dropTrigger(trigger);

    const [r1, r2] = await Promise.all([
      req('POST', `/deletion/requests/${deletion.id}/process`, ownerCookie),
      req('POST', `/deletion/requests/${deletion.id}/process`, ownerCookie),
    ]);
    const statuses = [r1.status, r2.status];
    assert.ok(statuses.every((s) => s < 500), `sem 5xx: ${statuses}`);
    assert.ok(statuses.some((s) => s === 201 || s === 200), `ao menos um sucesso: ${statuses}`);
    assert.ok(statuses.every((s) => [200, 201, 409].includes(s)), `somente sucesso/409: ${statuses}`);
    const finalReq = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });
    assert.equal(finalReq.status, 'completed');
    assert.equal(finalReq.attempts, 2);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 1);
    assert.equal(await prisma.userMemory.count({ where: { id: memId } }), 0);
  } finally {
    await dropTrigger(trigger);
  }
});

test('HTTP exclusão: recuperação de processamento abandonado', async () => {
  const { cookie: ownerCookie } = await login(USERA_PHONE);
  const memRes = await req('POST', '/memory/user', ownerCookie, { content: 'memoria abandonada' });
  const { id: memId } = await memRes.json();
  const trigger = `trg_del_aband_${memId}`;
  try {
    await createFailDeleteTrigger(trigger, 'UserMemory', memId);
    const delRes = await req('POST', '/deletion/request', ownerCookie, { subjectType: 'user_memory', subjectId: memId });
    const deletion = await delRes.json();
    await dropTrigger(trigger);

    await prisma.deletionRequest.update({
      where: { id: deletion.id },
      data: {
        status: 'processing',
        processingStartedAt: new Date(Date.now() - 10 * 60 * 1000),
        processingToken: 'stale-token-http',
      },
    });
    const retry = await req('POST', `/deletion/requests/${deletion.id}/process`, ownerCookie);
    assert.ok(retry.ok, `deveria recuperar lease abandonado, status=${retry.status}`);
    const body = await retry.json();
    assert.equal(body.status, 'completed');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 1);
    assert.equal(await prisma.userMemory.count({ where: { id: memId } }), 0);
  } finally {
    await dropTrigger(trigger);
  }
});

test('HTTP exclusão: recurso já inexistente conclui de forma idempotente com tombstone', async () => {
  const { cookie: ownerCookie } = await login(USERA_PHONE);
  const missingId = `missing-memory-${Date.now()}`;
  const created = await prisma.deletionRequest.create({
    data: {
      subjectType: 'user_memory',
      subjectHash: hmacSubject('user_memory', missingId),
      subjectRef: encryptSubject(missingId),
      subjectRefKeyVersion: ENCRYPTION_VERSION,
      subjectHashKeyVersion: HMAC_VERSION,
      requesterUserId: seeded.userA.id,
      orgId: null,
      status: 'pending',
    },
  });
  const process = await req('POST', `/deletion/requests/${created.id}/process`, ownerCookie);
  assert.ok(process.ok, `recurso inexistente deveria concluir, status=${process.status}`);
  const body = await process.json();
  assert.equal(body.status, 'completed');
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
});

test('HTTP exclusão: falha de dependência no expurgo parcial não cria tombstone e permite retry', async () => {
  const { cookie: ownerCookie } = await login(USERA_PHONE);
  const memRes = await req('POST', '/memory/user', ownerCookie, { content: 'memoria com embedding' });
  const { id: memId } = await memRes.json();
  await prisma.memoryEmbedding.create({
    data: { memoryId: memId, userId: seeded.userA.id, model: 'test-embed', dimensions: 2, vector: '[1,2]' },
  });
  const trigger = `trg_del_dep_${memId}`;
  try {
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER "${trigger}" BEFORE DELETE ON "MemoryEmbedding" WHEN old.memoryId = '${memId}' BEGIN SELECT RAISE(ABORT, 'dependency failure'); END;`,
    );
    const delRes = await req('POST', '/deletion/request', ownerCookie, { subjectType: 'user_memory', subjectId: memId });
    const deletion = await delRes.json();
    assert.equal(deletion.status, 'failed');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: memId } }), 'rollback deve manter a memória');
    assert.equal(await prisma.memoryEmbedding.count({ where: { memoryId: memId } }), 1, 'rollback deve manter o embedding');

    await dropTrigger(trigger);
    const retry = await req('POST', `/deletion/requests/${deletion.id}/process`, ownerCookie);
    assert.ok(retry.ok, `retry deveria concluir, status=${retry.status}`);
    const body = await retry.json();
    assert.equal(body.status, 'completed');
    assert.equal(await prisma.userMemory.count({ where: { id: memId } }), 0);
    assert.equal(await prisma.memoryEmbedding.count({ where: { memoryId: memId } }), 0);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 1);
  } finally {
    await dropTrigger(trigger);
  }
});

test('HTTP exclusão: subjectRef adulterado bloqueia, registra erro sanitizado e não cria tombstone', async () => {
  const { cookie: ownerCookie } = await login(USERA_PHONE);
  const memRes = await req('POST', '/memory/user', ownerCookie, { content: 'memoria ref adulterada' });
  const { id: memId } = await memRes.json();
  const trigger = `trg_del_ref_${memId}`;
  try {
    await createFailDeleteTrigger(trigger, 'UserMemory', memId);
    const delRes = await req('POST', '/deletion/request', ownerCookie, { subjectType: 'user_memory', subjectId: memId });
    const deletion = await delRes.json();
    await dropTrigger(trigger);

    const tampered = randomBytes(60).toString('base64');
    await prisma.deletionRequest.update({ where: { id: deletion.id }, data: { subjectRef: tampered } });
    const r = await req('POST', `/deletion/requests/${deletion.id}/process`, ownerCookie);
    assert.equal(r.status, 403);
    const body = await r.json();
    assert.ok(!String(body.message || '').includes(tampered), 'não pode revelar a referência');
    assert.ok(!String(body.message || '').includes('base64'));
    const updated = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });
    assert.notEqual(updated.status, 'completed');
    assert.ok(updated.lastError);
    assert.ok(!updated.lastError.includes(tampered));
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: memId } }), 'memória não deve ser removida');
  } finally {
    await dropTrigger(trigger);
  }
});

test('HTTP exclusão: versão de chave ausente bloqueia (fail closed)', async () => {
  const { cookie: ownerCookie } = await login(USERA_PHONE);
  const memRes = await req('POST', '/memory/user', ownerCookie, { content: 'memoria versao ausente' });
  const { id: memId } = await memRes.json();
  const trigger = `trg_del_ver_${memId}`;
  try {
    await createFailDeleteTrigger(trigger, 'UserMemory', memId);
    const delRes = await req('POST', '/deletion/request', ownerCookie, { subjectType: 'user_memory', subjectId: memId });
    const deletion = await delRes.json();
    await dropTrigger(trigger);

    await prisma.deletionRequest.update({
      where: { id: deletion.id },
      data: { subjectRefKeyVersion: 'aes-256-gcm-v99' },
    });
    const r = await req('POST', `/deletion/requests/${deletion.id}/process`, ownerCookie);
    assert.equal(r.status, 403);
    const updated = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });
    assert.notEqual(updated.status, 'completed');
    assert.equal(updated.lastError, 'chave de criptografia indisponivel');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: memId } }));
  } finally {
    await dropTrigger(trigger);
  }
});

test('HTTP exclusão: subjectHash adulterado bloqueia (fail closed)', async () => {
  const { cookie: ownerCookie } = await login(USERA_PHONE);
  const memRes = await req('POST', '/memory/user', ownerCookie, { content: 'memoria hash adulterado' });
  const { id: memId } = await memRes.json();
  const trigger = `trg_del_hash_${memId}`;
  try {
    await createFailDeleteTrigger(trigger, 'UserMemory', memId);
    const delRes = await req('POST', '/deletion/request', ownerCookie, { subjectType: 'user_memory', subjectId: memId });
    const deletion = await delRes.json();
    await dropTrigger(trigger);

    await prisma.deletionRequest.update({
      where: { id: deletion.id },
      data: { subjectHash: 'f'.repeat(64) },
    });
    const r = await req('POST', `/deletion/requests/${deletion.id}/process`, ownerCookie);
    assert.equal(r.status, 403);
    const updated = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });
    assert.notEqual(updated.status, 'completed');
    assert.equal(updated.lastError, 'integridade do subjectHash invalida');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: memId } }));
  } finally {
    await dropTrigger(trigger);
  }
});

test('HTTP exclusão: usuário sem autorização não reprocessa solicitação alheia (403 não engolido)', async () => {
  const { cookie: ownerCookie } = await login(USERA_PHONE);
  const { cookie: outsiderCookie } = await login(USERD_PHONE);
  const memRes = await req('POST', '/memory/user', ownerCookie, { content: 'memoria alheia' });
  const { id: memId } = await memRes.json();
  const trigger = `trg_del_out_${memId}`;
  try {
    await createFailDeleteTrigger(trigger, 'UserMemory', memId);
    const delRes = await req('POST', '/deletion/request', ownerCookie, { subjectType: 'user_memory', subjectId: memId });
    const deletion = await delRes.json();
    await dropTrigger(trigger);

    const r = await req('POST', `/deletion/requests/${deletion.id}/process`, outsiderCookie);
    assert.equal(r.status, 403);
    const updated = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });
    assert.equal(updated.status, 'failed');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 0);
  } finally {
    await dropTrigger(trigger);
  }
});

// ===================== SEGURANÇA / ISOLAMENTO (ETAPA 06) =====================

test('HTTP 06: chat aplica Privacy Guard antes de enviar ao modelo e persistir', async () => {
  const { cookie } = await login(USERA_PHONE);
  const r = await req('POST', '/chat', cookie, { message: 'Meu CPF e 123.456.789-09 e email teste@exemplo.com' });
  assert.ok(r.ok);
  const data = await r.json();
  assert.ok(data.conversationId);
  const messages = await prisma.message.findMany({ where: { conversationId: data.conversationId } });
  const userMsg = messages.find((m) => m.role === 'user');
  assert.ok(userMsg, 'mensagem do usuário deve existir');
  assert.ok(!userMsg.content.includes('123.456.789-09'), 'CPF não deve ser persistido em claro');
  assert.ok(!userMsg.content.includes('teste@exemplo.com'), 'email não deve ser persistido em claro');
  assert.ok(userMsg.content.includes('***.***.***-**'));
});

test('HTTP 06: memória pessoal rejeita originOrgId sem membership ativa do dono', async () => {
  const { cookie } = await login(USERA_PHONE);
  const r = await req('POST', '/memory/user', cookie, { content: 'memoria sem vinculo', originOrgId: seeded.org1.id });
  // userA tem membership na org1; usa um id inexistente para garantir rejeição
  const r2 = await req('POST', '/memory/user', cookie, { content: 'memoria sem vinculo', originOrgId: 'org-sem-membership' });
  assert.equal(r2.status, 403);
  assert.ok(r.ok);
});

test('HTTP 06: usuário comum não lista rascunhos globais nem de outra organização pela governança', async () => {
  const { cookie: adminCookie } = await login(ADMIN_PHONE);
  const { cookie: userCookie } = await login(USERA_PHONE);
  const adminOrgCookie = (await login(USERB_PHONE)).cookie;
  const globalDraft = await req('POST', '/governance/draft', adminCookie, { orgId: null, title: 'DraftGlobal06', content: 'segredo global' });
  assert.equal(globalDraft.status, 201);
  const globalId = (await globalDraft.json()).id;
  const orgDraftId = await createOrgDraft(seeded.org2.id, adminOrgCookie, 'DraftOrg06');

  const listUser = await req('GET', '/governance/list?status=draft', userCookie);
  assert.equal(listUser.status, 200);
  const rowsUser = await listUser.json();
  assert.ok(Array.isArray(rowsUser));
  assert.ok(!rowsUser.some((k) => k.id === globalId), 'rascunho global não pode vazar');
  assert.ok(!rowsUser.some((k) => k.id === orgDraftId), 'rascunho de org sem ADMIN não pode vazar');
  const listNoStatus = await (await req('GET', '/governance/list', userCookie)).json();
  assert.ok(!listNoStatus.some((k) => k.id === globalId));
  assert.ok(!listNoStatus.some((k) => k.id === orgDraftId));
});

test('HTTP 06: membership rejeita papel inválido e exclusão rejeita entrada inválida', async () => {
  const { cookie: adminCookie } = await login(ADMIN_PHONE);
  const { cookie: userCookie } = await login(USERA_PHONE);
  const badRole = await req('POST', `/organizations/${seeded.org1.id}/members`, adminCookie, { userId: seeded.userD.id, role: 'SUPER_ADMIN' });
  assert.equal(badRole.status, 400);
  const badType = await req('POST', '/deletion/request', userCookie, { subjectType: 'user', subjectId: 'x' });
  assert.equal(badType.status, 400);
  const badReason = await req('POST', '/deletion/request', userCookie, { subjectType: 'user_memory', subjectId: 'x', reason: 'r'.repeat(2000) });
  assert.equal(badReason.status, 400);
});

test('HTTP organizações: ADMIN lista e remove membros sem poder remover o último ADMIN', async () => {
  const { cookie: orgAdminCookie } = await login(USERB_PHONE);
  const { cookie: memberCookie } = await login(USERA_PHONE);
  const add = await req('POST', `/organizations/${seeded.org2.id}/members`, orgAdminCookie, {
    userId: seeded.userD.id,
    role: 'USER',
  });
  assert.equal(add.status, 201);

  const list = await req('GET', `/organizations/${seeded.org2.id}/members`, orgAdminCookie);
  assert.equal(list.status, 200);
  const members = await list.json();
  assert.deepEqual(new Set(members.map((item) => item.userId)), new Set([seeded.userA.id, seeded.userB.id, seeded.userD.id]));

  const denied = await req('GET', `/organizations/${seeded.org2.id}/members`, memberCookie);
  assert.equal(denied.status, 403);
  const lastAdmin = await req('DELETE', `/organizations/${seeded.org2.id}/members/${seeded.userB.id}`, orgAdminCookie);
  assert.equal(lastAdmin.status, 400);
  const removed = await req('DELETE', `/organizations/${seeded.org2.id}/members/${seeded.userD.id}`, orgAdminCookie);
  assert.equal(removed.status, 200);
  assert.equal((await prisma.membership.findUnique({
    where: { userId_orgId: { userId: seeded.userD.id, orgId: seeded.org2.id } },
  })), null);
});

// ===================== AUTORIZAÇÃO NA EXCLUSÃO (ETAPA 05.5.1) =====================

test('HTTP exclusão 05.5.1: ator não autorizado com subjectRef inválido não altera status, attempts, processingToken nem gera auditoria', async () => {
  const { cookie: ownerCookie } = await login(USERA_PHONE);
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);
  const { cookie: outsiderCookie } = await login(USERD_PHONE);
  const memRes = await req('POST', '/memory/user', ownerCookie, { content: 'mem memoria nao autorizada', originOrgId: seeded.org2.id });
  const { id: memId } = await memRes.json();
  const trigger = `trg_del_unauth_${memId}`;
  try {
    await createFailDeleteTrigger(trigger, 'UserMemory', memId);
    const delRes = await req('POST', '/deletion/request', ownerCookie, { subjectType: 'user_memory', subjectId: memId, orgId: seeded.org2.id });
    const deletion = await delRes.json();
    assert.equal(deletion.status, 'failed');
    await dropTrigger(trigger);

    const tampered = randomBytes(60).toString('base64');
    await prisma.deletionRequest.update({ where: { id: deletion.id }, data: { subjectRef: tampered } });
    const before = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });

    for (const attackerCookie of [adminOrgCookie, outsiderCookie]) {
      const attack = await req('POST', `/deletion/requests/${deletion.id}/process`, attackerCookie);
      assert.equal(attack.status, 403);
      const body = await attack.json();
      assert.ok(!String(body.message || '').includes(tampered));
    }
    const after = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });
    assert.equal(after.status, before.status);
    assert.equal(after.attempts, before.attempts);
    assert.equal(after.processingToken, before.processingToken);
    assert.equal(after.lastError, before.lastError);
    const auditCount = await prisma.auditEvent.count({
      where: { action: 'deletion.validation_failed', resourceId: deletion.id },
    });
    assert.equal(auditCount, 0, 'nenhuma auditoria de falha para ator não autorizado');
    assert.ok(await prisma.userMemory.findUnique({ where: { id: memId } }), 'memória intacta');

    // Proprietário legítimo recebe erro controlado de validação, sanitizado.
    const ownerAttempt = await req('POST', `/deletion/requests/${deletion.id}/process`, ownerCookie);
    assert.equal(ownerAttempt.status, 403);
    const ownerBody = await ownerAttempt.json();
    assert.equal(ownerBody.message, 'Não foi possível validar a solicitação de exclusão.');
    assert.ok(!String(ownerBody.message || '').includes(tampered));
    const ownerUpdated = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });
    assert.notEqual(ownerUpdated.status, 'completed');
    assert.equal(ownerUpdated.lastError, 'falha ao decifrar referencia');
    assert.ok(!String(ownerUpdated.lastError || '').includes(tampered));
    const ownerDetail = await req('GET', `/deletion/requests/${deletion.id}`, ownerCookie);
    assert.equal(ownerDetail.status, 403);
    const ownerDetailBody = await ownerDetail.json();
    assert.ok(!JSON.stringify(ownerDetailBody).includes(tampered));
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 0);
  } finally {
    await dropTrigger(trigger);
  }
});

test('HTTP exclusão 05.5.1: ator não autorizado com versão de chave ausente não altera estado', async () => {
  const { cookie: ownerCookie } = await login(USERA_PHONE);
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);
  const { cookie: outsiderCookie } = await login(USERD_PHONE);
  const memRes = await req('POST', '/memory/user', ownerCookie, { content: 'mem versao nao autorizada', originOrgId: seeded.org2.id });
  const { id: memId } = await memRes.json();
  const trigger = `trg_del_unauth_ver_${memId}`;
  try {
    await createFailDeleteTrigger(trigger, 'UserMemory', memId);
    const delRes = await req('POST', '/deletion/request', ownerCookie, { subjectType: 'user_memory', subjectId: memId, orgId: seeded.org2.id });
    const deletion = await delRes.json();
    await dropTrigger(trigger);
    await prisma.deletionRequest.update({
      where: { id: deletion.id },
      data: { subjectRefKeyVersion: 'aes-256-gcm-v99' },
    });
    const before = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });
    for (const attackerCookie of [adminOrgCookie, outsiderCookie]) {
      const attack = await req('POST', `/deletion/requests/${deletion.id}/process`, attackerCookie);
      assert.equal(attack.status, 403);
    }
    const after = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });
    assert.equal(after.status, before.status);
    assert.equal(after.attempts, before.attempts);
    assert.equal(after.processingToken, before.processingToken);
    assert.equal(after.lastError, before.lastError);
    assert.equal(
      await prisma.auditEvent.count({ where: { action: 'deletion.validation_failed', resourceId: deletion.id } }),
      0,
    );
    assert.ok(await prisma.userMemory.findUnique({ where: { id: memId } }), 'memória intacta');

    // Proprietário legítimo detecta versão ausente com erro sanitizado.
    const ownerAttempt = await req('POST', `/deletion/requests/${deletion.id}/process`, ownerCookie);
    assert.equal(ownerAttempt.status, 403);
    const ownerUpdated = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });
    assert.equal(ownerUpdated.lastError, 'chave de criptografia indisponivel');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 0);

    // SUPER_ADMIN pode atuar conforme política.
    const { cookie: superCookie } = await login(ADMIN_PHONE);
    const superAttempt = await req('POST', `/deletion/requests/${deletion.id}/process`, superCookie);
    assert.equal(superAttempt.status, 403, 'versão de chave continua fail-closed mesmo para SUPER_ADMIN');
    const superUpdated = await prisma.deletionRequest.findUnique({ where: { id: deletion.id } });
    assert.equal(superUpdated.status, 'failed');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: deletion.id } }), 0);
  } finally {
    await dropTrigger(trigger);
  }
});

test('HTTP exclusão 05.5.1: detalhe da solicitação não expõe subjectRef, subjectHash nem versões de chave', async () => {
  const { cookie: ownerCookie } = await login(USERA_PHONE);
  const memRes = await req('POST', '/memory/user', ownerCookie, { content: 'mem detalhe sanitizado' });
  const { id: memId } = await memRes.json();
  const delRes = await req('POST', '/deletion/request', ownerCookie, { subjectType: 'user_memory', subjectId: memId });
  assert.equal(delRes.status, 201);
  const deletion = await delRes.json();
  assert.equal(deletion.status, 'completed');
  for (const field of ['subjectRef', 'subjectHash', 'subjectRefKeyVersion', 'subjectHashKeyVersion']) {
    assert.equal(deletion[field], undefined, `resposta não deve expor ${field}`);
  }
  const detail = await req('GET', `/deletion/requests/${deletion.id}`, ownerCookie);
  assert.equal(detail.status, 200);
  const body = await detail.json();
  for (const field of ['subjectRef', 'subjectHash', 'subjectRefKeyVersion', 'subjectHashKeyVersion']) {
    assert.equal(body[field], undefined, `detalhe não deve expor ${field}`);
  }
  const list = await req('GET', '/deletion/requests', ownerCookie);
  assert.equal(list.status, 200);
  const rows = await list.json();
  const found = rows.find((r) => r.id === deletion.id);
  assert.ok(found);
  assert.equal(found.subjectRef, undefined);
  assert.equal(found.subjectHash, undefined);
});

// ===================== GOVERNANÇA (ETAPA 05.5) =====================

async function createOrgDraft(orgId, cookie, title = 'K') {
  const r = await req('POST', '/governance/draft', cookie, { orgId, title, content: `conteudo ${title}` });
  assert.equal(r.status, 201);
  return (await r.json()).id;
}

test('HTTP governança: fluxo org completo e revisão independente (autor não aprova o próprio conteúdo)', async () => {
  const { cookie: userCookie } = await login(USERA_PHONE);
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);
  const id = await createOrgDraft(seeded.org2.id, userCookie, 'OrgFlow');
  assert.equal((await req('POST', `/governance/submit/${id}`, userCookie)).status, 201);
  const selfApprove = await req('POST', `/governance/approve/${id}`, userCookie);
  assert.equal(selfApprove.status, 403);
  const approve = await req('POST', `/governance/approve/${id}`, adminOrgCookie);
  assert.equal(approve.status, 201);
  const publish = await req('POST', `/governance/publish/${id}`, adminOrgCookie);
  assert.equal(publish.status, 201);

  // autor ADMIN também não pode aprovar o próprio conteúdo
  const ownId = await createOrgDraft(seeded.org2.id, adminOrgCookie, 'SelfAdmin');
  assert.equal((await req('POST', `/governance/submit/${ownId}`, adminOrgCookie)).status, 201);
  const ownApprove = await req('POST', `/governance/approve/${ownId}`, adminOrgCookie);
  assert.equal(ownApprove.status, 403);
});

test('HTTP governança: publicação sem aprovação negada', async () => {
  const { cookie: userCookie } = await login(USERA_PHONE);
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);
  const id = await createOrgDraft(seeded.org2.id, userCookie, 'NoApprove');
  assert.equal((await req('POST', `/governance/submit/${id}`, userCookie)).status, 201);
  const publish = await req('POST', `/governance/publish/${id}`, adminOrgCookie);
  assert.equal(publish.status, 403);
  const k = await prisma.sharedKnowledge.findUnique({ where: { id } });
  assert.equal(k.status, 'pending_review');
});

test('HTTP governança: membership revogada antes da aprovação impede', async () => {
  const { cookie: userCookie } = await login(USERA_PHONE);
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);
  const id = await createOrgDraft(seeded.org2.id, userCookie, 'RevokedApprove');
  assert.equal((await req('POST', `/governance/submit/${id}`, userCookie)).status, 201);
  await prisma.membership.update({
    where: { userId_orgId: { userId: seeded.userB.id, orgId: seeded.org2.id } },
    data: { active: false },
  });
  try {
    const approve = await req('POST', `/governance/approve/${id}`, adminOrgCookie);
    assert.equal(approve.status, 403);
    const k = await prisma.sharedKnowledge.findUnique({ where: { id } });
    assert.equal(k.status, 'pending_review');
  } finally {
    await prisma.membership.update({
      where: { userId_orgId: { userId: seeded.userB.id, orgId: seeded.org2.id } },
      data: { active: true },
    });
  }
});

test('HTTP governança: membership revogada antes da publicação impede', async () => {
  const { cookie: userCookie } = await login(USERA_PHONE);
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);
  const id = await createOrgDraft(seeded.org2.id, userCookie, 'RevokedPublish');
  assert.equal((await req('POST', `/governance/submit/${id}`, userCookie)).status, 201);
  assert.equal((await req('POST', `/governance/approve/${id}`, adminOrgCookie)).status, 201);
  await prisma.membership.update({
    where: { userId_orgId: { userId: seeded.userB.id, orgId: seeded.org2.id } },
    data: { active: false },
  });
  try {
    const publish = await req('POST', `/governance/publish/${id}`, adminOrgCookie);
    assert.equal(publish.status, 403);
    const k = await prisma.sharedKnowledge.findUnique({ where: { id } });
    assert.equal(k.status, 'approved');
  } finally {
    await prisma.membership.update({
      where: { userId_orgId: { userId: seeded.userB.id, orgId: seeded.org2.id } },
      data: { active: true },
    });
  }
  const publish = await req('POST', `/governance/publish/${id}`, adminOrgCookie);
  assert.equal(publish.status, 201);
});

test('HTTP governança: duas aprovações concorrentes geram uma única transição', async () => {
  const { cookie: userCookie } = await login(USERA_PHONE);
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);
  const id = await createOrgDraft(seeded.org2.id, userCookie, 'ConcApprove');
  assert.equal((await req('POST', `/governance/submit/${id}`, userCookie)).status, 201);

  const [r1, r2] = await Promise.all([
    req('POST', `/governance/approve/${id}`, adminOrgCookie),
    req('POST', `/governance/approve/${id}`, adminOrgCookie),
  ]);
  const statuses = [r1.status, r2.status];
  assert.ok(statuses.every((s) => s < 500), `sem 5xx: ${statuses}`);
  const successes = statuses.filter((s) => s === 200 || s === 201).length;
  assert.equal(successes, 1, `exatamente uma aprovação: ${statuses}`);
  const k = await prisma.sharedKnowledge.findUnique({ where: { id } });
  assert.equal(k.status, 'approved');
  const approveVersions = await prisma.knowledgeVersion.count({ where: { knowledgeId: id, changeType: 'approve' } });
  assert.equal(approveVersions, 1);
});

test('HTTP governança: duas publicações concorrentes geram uma única transição', async () => {
  const { cookie: userCookie } = await login(USERA_PHONE);
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);
  const id = await createOrgDraft(seeded.org2.id, userCookie, 'ConcPublish');
  assert.equal((await req('POST', `/governance/submit/${id}`, userCookie)).status, 201);
  assert.equal((await req('POST', `/governance/approve/${id}`, adminOrgCookie)).status, 201);

  const [r1, r2] = await Promise.all([
    req('POST', `/governance/publish/${id}`, adminOrgCookie),
    req('POST', `/governance/publish/${id}`, adminOrgCookie),
  ]);
  const statuses = [r1.status, r2.status];
  assert.ok(statuses.every((s) => s < 500), `sem 5xx: ${statuses}`);
  const successes = statuses.filter((s) => s === 200 || s === 201).length;
  assert.equal(successes, 1, `exatamente uma publicação: ${statuses}`);
  const k = await prisma.sharedKnowledge.findUnique({ where: { id } });
  assert.equal(k.status, 'published');
  const publishVersions = await prisma.knowledgeVersion.count({ where: { knowledgeId: id, changeType: 'publish' } });
  assert.equal(publishVersions, 1);
});

test('HTTP governança: rejeição concorrente com aprovação gera uma única transição', async () => {
  const { cookie: userCookie } = await login(USERA_PHONE);
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);
  const id = await createOrgDraft(seeded.org2.id, userCookie, 'ConcReject');
  assert.equal((await req('POST', `/governance/submit/${id}`, userCookie)).status, 201);

  const [approve, reject] = await Promise.all([
    req('POST', `/governance/approve/${id}`, adminOrgCookie),
    req('POST', `/governance/reject/${id}`, adminOrgCookie, { reason: 'concorrente' }),
  ]);
  const statuses = [approve.status, reject.status];
  assert.ok(statuses.every((s) => s < 500), `sem 5xx: ${statuses}`);
  const successes = statuses.filter((s) => s === 200 || s === 201).length;
  assert.equal(successes, 1, `exatamente uma transição: ${statuses}`);
  const k = await prisma.sharedKnowledge.findUnique({ where: { id } });
  assert.ok(['approved', 'rejected'].includes(k.status), `status final inesperado: ${k.status}`);
  const transitions = await prisma.knowledgeVersion.count({ where: { knowledgeId: id, changeType: { in: ['approve', 'reject'] } } });
  assert.equal(transitions, 1);
});

test('HTTP governança: tentativa de operar conhecimento de outra organização é negada', async () => {
  const { cookie: userCookie } = await login(USERA_PHONE);
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);
  const id = await createOrgDraft(seeded.org1.id, userCookie, 'OtherOrg');
  assert.equal((await req('POST', `/governance/submit/${id}`, userCookie)).status, 201);

  assert.equal((await req('POST', `/governance/approve/${id}`, adminOrgCookie)).status, 403);
  assert.equal((await req('POST', `/governance/reject/${id}`, adminOrgCookie, {})).status, 403);
  assert.equal((await req('POST', `/governance/publish/${id}`, adminOrgCookie)).status, 403);
  assert.equal((await req('POST', `/governance/delete/${id}`, adminOrgCookie)).status, 403);
  const k = await prisma.sharedKnowledge.findUnique({ where: { id } });
  assert.equal(k.status, 'pending_review');
  assert.equal(k.deletedAt, null);
});

test('HTTP governança: remover draft pelo autor funciona e remover publicado pelo autor é negado', async () => {
  const { cookie: userCookie } = await login(USERA_PHONE);
  const { cookie: adminOrgCookie } = await login(USERB_PHONE);

  const draftId = await createOrgDraft(seeded.org2.id, userCookie, 'RemoveDraft');
  const removed = await req('POST', `/governance/delete/${draftId}`, userCookie);
  assert.equal(removed.status, 201);
  const draft = await prisma.sharedKnowledge.findUnique({ where: { id: draftId } });
  assert.equal(draft.status, 'archived');
  assert.ok(draft.deletedAt);

  const pubId = await createOrgDraft(seeded.org2.id, userCookie, 'RemovePublished');
  assert.equal((await req('POST', `/governance/submit/${pubId}`, userCookie)).status, 201);
  assert.equal((await req('POST', `/governance/approve/${pubId}`, adminOrgCookie)).status, 201);
  assert.equal((await req('POST', `/governance/publish/${pubId}`, adminOrgCookie)).status, 201);
  const authorRemove = await req('POST', `/governance/delete/${pubId}`, userCookie);
  assert.equal(authorRemove.status, 403);
  const adminRemove = await req('POST', `/governance/delete/${pubId}`, adminOrgCookie);
  assert.equal(adminRemove.status, 201);
  const pub = await prisma.sharedKnowledge.findUnique({ where: { id: pubId } });
  assert.equal(pub.status, 'archived');
  assert.ok(pub.deletedAt);
});
