import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import bcrypt from '../node_modules/bcryptjs/index.js';
import {
  assertSafeTestDatabase,
  assertSameServer,
  quotePgIdent,
} from '../scripts/pg-test-utils.mjs';

const RUN = process.env.TRIBUTAI_PG_TEST === '1';
const BACKEND = path.resolve('.');
const PG_URL = process.env.DATABASE_URL || '';

const PASSWORD = 'TestPass123!@#';
const HMAC_KEY = 'a'.repeat(40);
const ENCRYPTION_KEY = 'b'.repeat(40);
const HMAC_VERSION = 'hmac-sha256-v1';
const ENCRYPTION_VERSION = 'aes-256-gcm-v1';
const TERMS_VERSION = '1.0';

let prisma = null;
let target = null;
let admin = null;
let seeded = null;
let serverA = null;
let serverB = null;
let baseA = '';
let baseB = '';
let portA = 0;
let portB = 0;

const logs = [];
const sensitiveValues = [];
const cookieCache = new Map();

if (RUN) {
  target = assertSafeTestDatabase(PG_URL, { role: 'target' });
  if (process.env.PG_TEST_ADMIN_URL) {
    admin = assertSafeTestDatabase(process.env.PG_TEST_ADMIN_URL, { role: 'admin' });
    assertSameServer(target, admin);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function runPrisma(args) {
  return execFileSync(process.execPath, ['node_modules/prisma/build/index.js', ...args], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: PG_URL },
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  });
}

function serverEnv(port) {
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
    DELETION_ACTIVE_KEY_VERSION: HMAC_VERSION,
    DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: ENCRYPTION_VERSION,
  };
}

async function startServer(label) {
  let lastError = '';
  for (let attempt = 0; attempt < 6; attempt++) {
    const port = await findFreePort();
    const child = spawn(process.execPath, ['dist/main.js'], {
      cwd: BACKEND,
      env: serverEnv(port),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (d) => logs.push(`[${label}] ${d.toString()}`));
    child.stderr.on('data', (d) => logs.push(`[${label}] ${d.toString()}`));
    let exited = false;
    child.on('exit', () => {
      exited = true;
    });
    let ready = false;
    for (let i = 0; i < 100 && !exited; i++) {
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
      return { child, port, base: `http://127.0.0.1:${port}` };
    }
    lastError = logs.slice(-40).join('');
    await killChild(child);
    await sleep(200);
  }
  throw new Error(`Instância ${label} não iniciou em PostgreSQL.\n${lastError}`);
}

async function fetchWithRetry(url, opts) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fetch(url, opts);
    } catch (e) {
      lastErr = e;
      if (!['ECONNRESET', 'UND_ERR_SOCKET'].includes(e?.cause?.code)) throw e;
      await sleep(100);
    }
  }
  throw lastErr;
}

async function req(base, method, p, cookie, body) {
  const opts = { method, headers: {} };
  if (cookie) opts.headers.Cookie = cookie;
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  return fetchWithRetry(`${base}/api${p}`, opts);
}

async function login(phone) {
  const key = `${baseA}|${phone}`;
  if (cookieCache.has(key)) return cookieCache.get(key);
  const r = await req(baseA, 'POST', '/auth/login', null, { phone, password: PASSWORD });
  assert.equal(r.status, 200, `login falhou para ${phone}`);
  const setCookie = r.headers.get('set-cookie');
  const cookie = setCookie.split(';')[0];
  const token = decodeURIComponent(cookie.split('=')[1] || '');
  if (token) sensitiveValues.push(token);
  cookieCache.set(key, cookie);
  return cookie;
}

async function seed() {
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  const baseUser = {
    passwordHash,
    role: 'USER',
    active: true,
    termsAcceptedVersion: TERMS_VERSION,
    termsAcceptedAt: new Date(),
  };
  const adminUser = await prisma.user.create({ data: { ...baseUser, phone: '5511900000010', role: 'SUPER_ADMIN' } });
  const admin2 = await prisma.user.create({ data: { ...baseUser, phone: '5511900000011', role: 'SUPER_ADMIN' } });
  const adminOrg = await prisma.user.create({ data: { ...baseUser, phone: '5511900000012' } });
  const userA = await prisma.user.create({ data: { ...baseUser, phone: '5511900000013' } });
  const userB = await prisma.user.create({ data: { ...baseUser, phone: '5511900000014' } });
  const userC = await prisma.user.create({ data: { ...baseUser, phone: '5511900000015' } });

  const org1 = await prisma.organization.create({ data: { name: 'Org HTTP 1', slug: 'org-http-1' } });
  const org2 = await prisma.organization.create({ data: { name: 'Org HTTP 2', slug: 'org-http-2' } });

  await prisma.membership.create({ data: { userId: adminOrg.id, orgId: org1.id, role: 'ADMIN', active: true } });
  await prisma.membership.create({ data: { userId: userA.id, orgId: org1.id, role: 'USER', active: true } });
  await prisma.membership.create({ data: { userId: userB.id, orgId: org2.id, role: 'USER', active: true } });

  const globalDoc = await prisma.document.create({
    data: { title: 'Regra Global Tributaria', content: 'prazo global de homologacao tributaria 2468', status: 'ready', orgId: null },
  });
  await prisma.chunk.create({ data: { documentId: globalDoc.id, content: 'prazo global de homologacao tributaria 2468', position: 0 } });

  const org1Doc = await prisma.document.create({
    data: { title: 'Regra Org1', content: 'prazo organizacao um 1357', status: 'ready', orgId: org1.id },
  });
  await prisma.chunk.create({ data: { documentId: org1Doc.id, content: 'prazo organizacao um 1357', position: 0 } });

  const org2Doc = await prisma.document.create({
    data: { title: 'Regra Org2', content: 'prazo organizacao dois 9753', status: 'ready', orgId: org2.id },
  });
  await prisma.chunk.create({ data: { documentId: org2Doc.id, content: 'prazo organizacao dois 9753', position: 0 } });

  return { admin: adminUser, admin2, adminOrg, userA, userB, userC, org1, org2, globalDoc, org1Doc, org2Doc };
}

async function createFailDeleteTrigger(name, table, id) {
  const safeId = String(id).replace(/'/g, "''");
  await prisma.$executeRawUnsafe(
    `CREATE OR REPLACE FUNCTION ${name}_fn() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'falha simulada de homologacao'; END; $$ LANGUAGE plpgsql`,
  );
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${name}" ON "${table}"`);
  await prisma.$executeRawUnsafe(
    `CREATE TRIGGER "${name}" BEFORE DELETE ON "${table}" FOR EACH ROW WHEN (OLD.id = '${safeId}') EXECUTE FUNCTION ${name}_fn()`,
  );
}

async function dropFailDeleteTrigger(name, table) {
  try {
    await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${name}" ON "${table}"`);
  } catch {}
  try {
    await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${name}_fn()`);
  } catch {}
}

if (RUN) {
  before(async () => {
    if (!admin) {
      throw new Error('PG_TEST_ADMIN_URL é obrigatória para recriar o banco isolado da homologação HTTP.');
    }
    runPrisma(['generate', '--schema', 'prisma/postgresql/schema.prisma']);
    const { PrismaClient } = await import('../generated/postgresql/index.js');

    const safeTarget = assertSafeTestDatabase(PG_URL, { role: 'target' });
    const safeAdmin = assertSafeTestDatabase(process.env.PG_TEST_ADMIN_URL, { role: 'admin' });
    assertSameServer(safeTarget, safeAdmin);

    const adminClient = new PrismaClient({ datasources: { db: { url: safeAdmin.raw } } });
    await adminClient.$connect();
    try {
      // Revalida a segurança imediatamente antes do DROP DATABASE.
      const reTarget = assertSafeTestDatabase(PG_URL, { role: 'target' });
      const reAdmin = assertSafeTestDatabase(process.env.PG_TEST_ADMIN_URL, { role: 'admin' });
      assertSameServer(reTarget, reAdmin);
      const dbIdent = quotePgIdent(reTarget.database);
      await adminClient.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${dbIdent} WITH (FORCE)`);
      if (reTarget.username) {
        await adminClient.$executeRawUnsafe(`CREATE DATABASE ${dbIdent} OWNER ${quotePgIdent(reTarget.username)}`);
      } else {
        await adminClient.$executeRawUnsafe(`CREATE DATABASE ${dbIdent}`);
      }
    } finally {
      await adminClient.$disconnect();
    }

    runPrisma(['migrate', 'deploy', '--schema', 'prisma/postgresql/schema.prisma']);

    prisma = new PrismaClient({ datasources: { db: { url: PG_URL } } });
    await prisma.$connect();
    seeded = await seed();

    const startedA = await startServer('A');
    serverA = startedA.child;
    portA = startedA.port;
    baseA = startedA.base;

    const startedB = await startServer('B');
    serverB = startedB.child;
    portB = startedB.port;
    baseB = startedB.base;
  });

  after(async () => {
    for (const child of [serverA, serverB]) {
      try {
        await killChild(child);
      } catch {}
    }
    serverA = null;
    serverB = null;
    if (prisma) {
      try {
        await prisma.$disconnect();
      } catch {}
    }
    if (admin) {
      try {
        const safeTarget = assertSafeTestDatabase(PG_URL, { role: 'target' });
        const safeAdmin = assertSafeTestDatabase(process.env.PG_TEST_ADMIN_URL, { role: 'admin' });
        assertSameServer(safeTarget, safeAdmin);
        const { PrismaClient } = await import('../generated/postgresql/index.js');
        const adminClient = new PrismaClient({ datasources: { db: { url: safeAdmin.raw } } });
        await adminClient.$connect();
        try {
          await adminClient.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${quotePgIdent(safeTarget.database)} WITH (FORCE)`);
        } finally {
          await adminClient.$disconnect();
        }
      } catch (e) {
        console.error(`Cleanup PostgreSQL HTTP não executado: ${e.message}`);
      }
    }
  });
}

process.on('exit', () => {
  for (const child of [serverA, serverB]) {
    if (child && child.exitCode === null) {
      try {
        child.kill('SIGKILL');
      } catch {}
    }
  }
});

// ===================== AMBIENTE E INSTÂNCIAS =====================

test('HTTP PG: health responde e o banco é o PostgreSQL 17 de teste', { skip: !RUN }, async () => {
  const hA = await (await fetchWithRetry(`${baseA}/api/health`)).json();
  assert.equal(hA.status, 'ok');
  assert.equal(hA.database, 'ok');
  assert.equal(hA.service, 'tributai-backend');
  const hB = await (await fetchWithRetry(`${baseB}/api/health`)).json();
  assert.equal(hB.database, 'ok');

  const [dbRow] = await prisma.$queryRawUnsafe('SELECT current_database() AS db');
  assert.equal(dbRow.db, target.database);
  assert.notEqual(dbRow.db, 'postgres');
  const [verRow] = await prisma.$queryRawUnsafe('SELECT version() AS version');
  assert.match(String(verRow.version), /PostgreSQL 17/);
});

test('HTTP PG: duas instâncias independentes respondem em portas distintas', { skip: !RUN }, async () => {
  assert.notEqual(portA, portB);
  assert.notEqual(serverA.pid, serverB.pid);
  const rA = await fetchWithRetry(`${baseA}/api/auth/me`);
  const rB = await fetchWithRetry(`${baseB}/api/auth/me`);
  assert.equal(rA.status, 401);
  assert.equal(rB.status, 401);
});

test('HTTP PG: requisições não autenticadas são recusadas nas duas instâncias', { skip: !RUN }, async () => {
  for (const base of [baseA, baseB]) {
    assert.equal((await req(base, 'GET', '/auth/me', null)).status, 401);
    assert.equal((await req(base, 'GET', '/memory/user', null)).status, 401);
    assert.equal((await req(base, 'POST', '/chat', null, { message: 'ola' })).status, 401);
    assert.equal((await req(base, 'GET', '/deletion/requests', null)).status, 401);
    assert.equal((await req(base, 'GET', '/audit/events', null)).status, 401);
    const invalidCookie = await req(base, 'GET', '/auth/me', 'tributai_session=token-invalido-0123456789012345');
    assert.equal(invalidCookie.status, 401);
  }
});

test('HTTP PG: sessão criada pela instância A é válida na instância B', { skip: !RUN }, async () => {
  const cookie = await login(seeded.userA.phone);
  const meA = await req(baseA, 'GET', '/auth/me', cookie);
  assert.equal(meA.status, 200);
  assert.equal((await meA.json()).user.id, seeded.userA.id);

  const meB = await req(baseB, 'GET', '/auth/me', cookie);
  assert.equal(meB.status, 200);
  assert.equal((await meB.json()).user.id, seeded.userA.id);

  const badLogin = await req(baseA, 'POST', '/auth/login', null, {
    phone: '5599999999999',
    password: 'SenhaErrada123!',
  });
  assert.equal(badLogin.status, 401);
  const badBody = await badLogin.json();
  assert.ok(!JSON.stringify(badBody).toLowerCase().includes('senhaerrada'));
});

// ===================== USUÁRIOS =====================

test('HTTP PG: criação, leitura e edição de usuários pelo admin refletem entre instâncias', { skip: !RUN }, async () => {
  const adminCookie = await login(seeded.admin.phone);
  const userCookie = await login(seeded.userA.phone);

  assert.equal((await req(baseB, 'GET', '/admin/users', userCookie)).status, 403);

  const createdRes = await req(baseA, 'POST', '/admin/users', adminCookie, { phone: '5511900000099' });
  assert.equal(createdRes.status, 201);
  const created = await createdRes.json();
  assert.equal(created.user.phone, '5511900000099');
  assert.ok(created.temporaryPassword);
  sensitiveValues.push(created.temporaryPassword);

  const listB = await req(baseB, 'GET', '/admin/users', adminCookie);
  assert.equal(listB.status, 200);
  const listBBody = await listB.json();
  assert.ok(listBBody.users.some((u) => u.id === created.user.id));

  const patchedRes = await req(baseB, 'PATCH', `/admin/users/${created.user.id}`, adminCookie, {
    phone: '5511900000100',
    active: false,
  });
  assert.equal(patchedRes.status, 200);
  const patched = (await patchedRes.json()).user;
  assert.equal(patched.phone, '5511900000100');
  assert.equal(patched.active, false);

  const listA = await req(baseA, 'GET', '/admin/users', adminCookie);
  assert.equal(listA.status, 200);
  const seen = (await listA.json()).users.find((u) => u.id === created.user.id);
  assert.equal(seen.phone, '5511900000100');
  assert.equal(seen.active, false);

  const disabledLogin = await req(baseA, 'POST', '/auth/login', null, {
    phone: '5511900000100',
    password: created.temporaryPassword,
  });
  assert.equal(disabledLogin.status, 401);
});

test('HTTP PG: isolamento de usuários na memória pessoal e edição entre instâncias', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const cB = await login(seeded.userB.phone);

  const createRes = await req(baseA, 'POST', '/memory/user', cA, {
    content: 'memoria pessoal HTTP PG inicial',
    title: 'Titulo A',
    userId: seeded.userB.id,
  });
  assert.equal(createRes.status, 201);
  const mem = await createRes.json();
  assert.equal(mem.ownerUserId, seeded.userA.id, 'userId do body deve ser ignorado');

  const gotB = await req(baseB, 'GET', `/memory/user/${mem.id}`, cA);
  assert.equal(gotB.status, 200);
  assert.equal((await gotB.json()).content, 'memoria pessoal HTTP PG inicial');

  const updB = await req(baseB, 'PUT', `/memory/user/${mem.id}`, cA, {
    content: 'memoria pessoal HTTP PG atualizada',
  });
  assert.equal(updB.status, 200);
  assert.equal((await updB.json()).content, 'memoria pessoal HTTP PG atualizada');

  const listA = await req(baseA, 'GET', '/memory/user', cA);
  assert.equal(listA.status, 200);
  const listBody = await listA.json();
  const item = listBody.find((m) => m.id === mem.id);
  assert.ok(item);
  assert.equal(item.content, 'memoria pessoal HTTP PG atualizada');

  const versionsRes = await req(baseA, 'GET', `/memory/user/${mem.id}/versions`, cA);
  assert.equal(versionsRes.status, 200);
  const versions = await versionsRes.json();
  assert.deepEqual(versions.map((v) => v.version), [1, 2]);

  // Outro usuário não lê, não edita e não exclui memória alheia.
  assert.equal((await req(baseB, 'GET', `/memory/user/${mem.id}`, cB)).status, 404);
  assert.equal((await req(baseA, 'PUT', `/memory/user/${mem.id}`, cB, { content: 'atacado' })).status, 404);
  assert.equal((await req(baseB, 'DELETE', `/memory/user/${mem.id}`, cB)).status, 404);
  const listB = await (await req(baseB, 'GET', '/memory/user', cB)).json();
  assert.ok(!listB.some((m) => m.id === mem.id));
  const still = await prisma.userMemory.findUnique({ where: { id: mem.id } });
  assert.equal(still.content, 'memoria pessoal HTTP PG atualizada');

  // Exclusão lógica pelo proprietário via instância B.
  assert.equal((await req(baseB, 'DELETE', `/memory/user/${mem.id}`, cA)).status, 200);
  assert.equal((await req(baseA, 'GET', `/memory/user/${mem.id}`, cA)).status, 404);
});

// ===================== ORGANIZAÇÕES =====================

test('HTTP PG: isolamento entre organizações em memória e permissões de papel', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone); // org1 / USER
  const cAdmin = await login(seeded.adminOrg.phone); // org1 / ADMIN
  const cB = await login(seeded.userB.phone); // org2 / USER
  const org1Id = seeded.org1.id;
  const org2Id = seeded.org2.id;

  const createRes = await req(baseA, 'POST', `/memory/org/${org1Id}`, cA, { content: 'memoria org1 inicial' });
  assert.equal(createRes.status, 201);
  const mem = await createRes.json();

  assert.equal((await req(baseB, 'GET', `/memory/org/${org1Id}`, cA)).status, 200);
  assert.equal((await req(baseB, 'GET', `/memory/org/${org1Id}/${mem.id}`, cA)).status, 200);

  // Usuário de outra organização não acessa nem altera dados da org1.
  assert.equal((await req(baseA, 'GET', `/memory/org/${org1Id}`, cB)).status, 403);
  assert.equal((await req(baseA, 'GET', `/memory/org/${org1Id}/${mem.id}`, cB)).status, 403);
  assert.equal((await req(baseA, 'POST', `/memory/org/${org1Id}`, cB, { content: 'x' })).status, 403);
  assert.equal((await req(baseA, 'PUT', `/memory/org/${org1Id}/${mem.id}`, cB, { content: 'x' })).status, 403);
  assert.equal((await req(baseA, 'DELETE', `/memory/org/${org1Id}/${mem.id}`, cB)).status, 403);
  assert.equal((await req(baseA, 'GET', `/memory/org/${org2Id}`, cA)).status, 403);

  // Edição por membro reflete na outra instância.
  const upd = await req(baseA, 'PUT', `/memory/org/${org1Id}/${mem.id}`, cA, {
    content: 'memoria org1 atualizada',
  });
  assert.equal(upd.status, 200);
  const gotByAdmin = await req(baseB, 'GET', `/memory/org/${org1Id}/${mem.id}`, cAdmin);
  assert.equal(gotByAdmin.status, 200);
  assert.equal((await gotByAdmin.json()).content, 'memoria org1 atualizada');

  // Exclusão exige ADMIN da organização.
  assert.equal((await req(baseA, 'DELETE', `/memory/org/${org1Id}/${mem.id}`, cA)).status, 403);
  assert.equal((await req(baseB, 'DELETE', `/memory/org/${org1Id}/${mem.id}`, cAdmin)).status, 200);
  assert.equal((await req(baseA, 'GET', `/memory/org/${org1Id}/${mem.id}`, cAdmin)).status, 404);

  // Listagem de organizações respeita membership.
  const orgsA = await (await req(baseA, 'GET', '/organizations', cA)).json();
  assert.ok(orgsA.some((m) => m.org?.id === org1Id));
  assert.ok(!orgsA.some((m) => m.org?.id === org2Id));
  assert.equal((await req(baseB, 'GET', `/organizations/${org2Id}`, cA)).status, 403);
  assert.equal((await req(baseB, 'GET', `/organizations/${org1Id}`, cA)).status, 200);
});

// ===================== CONVERSAS E PRIVACIDADE =====================

test('HTTP PG: conversas e histórico persistem e isolam usuários entre instâncias', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const cB = await login(seeded.userB.phone);

  const send = await req(baseA, 'POST', '/chat', cA, {
    message: 'consulta sobre prazo global homologacao tributaria 2468',
  });
  assert.equal(send.status, 201);
  const sent = await send.json();
  assert.ok(sent.conversationId);
  assert.equal(sent.persisted, true);
  const convId = sent.conversationId;

  const listB = await req(baseB, 'GET', '/chat/conversations', cA);
  assert.equal(listB.status, 200);
  assert.ok((await listB.json()).conversations.some((c) => c.id === convId));

  const detailB = await req(baseB, 'GET', `/chat/conversations/${convId}`, cA);
  assert.equal(detailB.status, 200);
  const detail = (await detailB.json()).conversation;
  assert.ok(detail.messages.some((m) => m.role === 'user'));
  assert.ok(detail.messages.some((m) => m.role === 'assistant'));

  // Outro usuário não lê a conversa.
  assert.equal((await req(baseB, 'GET', `/chat/conversations/${convId}`, cB)).status, 404);

  // Enviar usando conversationId alheio não grava na conversa do dono.
  const sendB = await req(baseA, 'POST', '/chat', cB, {
    message: 'tentativa usar conversa alheia',
    conversationId: convId,
  });
  assert.ok(sendB.status < 300);
  const sentB = await sendB.json();
  assert.notEqual(sentB.conversationId, convId);
  assert.equal(
    await prisma.message.count({ where: { conversationId: convId, content: 'tentativa usar conversa alheia' } }),
    0,
  );
});

test('HTTP PG: Privacy Guard mascara CPF e email no chat, no banco e na leitura', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const rawCpf = '123.456.789-09';
  const rawEmail = 'pessoa@exemplo.com';
  sensitiveValues.push(rawCpf, rawEmail);

  const send = await req(baseA, 'POST', '/chat', cA, {
    message: `Meu CPF ${rawCpf} e email ${rawEmail}`,
  });
  assert.equal(send.status, 201);
  const sent = await send.json();
  const rows = await prisma.message.findMany({ where: { conversationId: sent.conversationId } });
  const userMsg = rows.find((m) => m.role === 'user');
  assert.ok(userMsg);
  assert.ok(!userMsg.content.includes(rawCpf));
  assert.ok(!userMsg.content.includes(rawEmail));
  assert.ok(userMsg.content.includes('***.***.***-**'));
  assert.ok(userMsg.content.includes('[email mascarado]'));

  // Registro legado em claro é mascarado na leitura, sem alterar o banco.
  const legacy = await prisma.conversation.create({ data: { userId: seeded.userA.id, title: 'legado' } });
  await prisma.message.create({
    data: { conversationId: legacy.id, role: 'user', content: `CPF antigo ${rawCpf}` },
  });

  const detail = await req(baseB, 'GET', `/chat/conversations/${legacy.id}`, cA);
  assert.equal(detail.status, 200);
  const detailText = JSON.stringify(await detail.json());
  assert.ok(!detailText.includes(rawCpf));
  assert.ok(detailText.includes('***.***.***-**'));

  const listText = await (await req(baseB, 'GET', '/chat/conversations', cA)).text();
  assert.ok(!listText.includes(rawCpf));

  const stored = await prisma.message.findFirst({ where: { conversationId: legacy.id } });
  assert.ok(stored.content.includes(rawCpf), 'leitura não deve apagar o registro antigo');
});

// ===================== GOVERNANÇA E AUDITORIA =====================

test('HTTP PG: governança organizacional com revisão independente entre instâncias', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone); // org1 USER
  const cAdmin = await login(seeded.adminOrg.phone); // org1 ADMIN
  const cB = await login(seeded.userB.phone); // org2 USER

  const draftRes = await req(baseA, 'POST', '/governance/draft', cA, {
    orgId: seeded.org1.id,
    title: 'Norma Org1 HTTP',
    content: 'conteudo normativo org1',
  });
  assert.equal(draftRes.status, 201);
  const draft = await draftRes.json();
  assert.equal((await req(baseA, 'POST', `/governance/submit/${draft.id}`, cA)).status, 201);

  // Autor não aprova o próprio conteúdo; usuário de outra org não aprova.
  assert.equal((await req(baseB, 'POST', `/governance/approve/${draft.id}`, cA)).status, 403);
  assert.equal((await req(baseA, 'POST', `/governance/approve/${draft.id}`, cB)).status, 403);

  assert.equal((await req(baseB, 'POST', `/governance/approve/${draft.id}`, cAdmin)).status, 201);
  assert.equal((await req(baseA, 'POST', `/governance/publish/${draft.id}`, cAdmin)).status, 201);

  const listA = await req(baseA, 'GET', `/governance/list?orgId=${seeded.org1.id}`, cA);
  assert.equal(listA.status, 200);
  const found = (await listA.json()).find((k) => k.id === draft.id);
  assert.ok(found);
  assert.equal(found.status, 'published');

  const listB = await req(baseB, 'GET', `/governance/list?orgId=${seeded.org1.id}&status=published`, cA);
  assert.equal(listB.status, 200);
  assert.ok((await listB.json()).some((k) => k.id === draft.id));

  assert.equal((await req(baseB, 'GET', `/governance/list?orgId=${seeded.org1.id}`, cB)).status, 403);
});

test('HTTP PG: governança global exige aprovação independente e fica visível na outra instância', { skip: !RUN }, async () => {
  const cAdmin = await login(seeded.admin.phone);
  const cAdmin2 = await login(seeded.admin2.phone);
  const cA = await login(seeded.userA.phone);

  const draftRes = await req(baseA, 'POST', '/governance/draft', cAdmin, {
    title: 'Norma Global HTTP',
    content: 'conteudo normativo global',
  });
  assert.equal(draftRes.status, 201);
  const draft = await draftRes.json();
  assert.equal((await req(baseA, 'POST', `/governance/submit/${draft.id}`, cAdmin)).status, 201);

  assert.equal((await req(baseB, 'POST', `/governance/approve/${draft.id}`, cAdmin)).status, 403);
  // Conteúdo global pendente não é exposto a não-admin (404).
  assert.equal((await req(baseA, 'POST', `/governance/approve/${draft.id}`, cA)).status, 404);
  assert.equal((await req(baseB, 'POST', `/governance/approve/${draft.id}`, cAdmin2)).status, 201);
  assert.equal((await req(baseA, 'POST', `/governance/publish/${draft.id}`, cAdmin)).status, 201);

  const listB = await req(baseB, 'GET', '/governance/list', cA);
  assert.equal(listB.status, 200);
  assert.ok((await listB.json()).some((k) => k.id === draft.id && k.status === 'published'));
});

test('HTTP PG: auditoria registra eventos e restringe acesso por papel e organização', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const cAdminOrg = await login(seeded.adminOrg.phone);
  const cB = await login(seeded.userB.phone);
  const cSuper = await login(seeded.admin.phone);

  assert.equal((await req(baseA, 'GET', '/audit/events', cA)).status, 403);
  assert.equal((await req(baseA, 'GET', `/audit/events?orgId=${seeded.org1.id}`, cA)).status, 403);
  assert.equal((await req(baseA, 'GET', `/audit/events?orgId=${seeded.org2.id}`, cA)).status, 403);
  assert.equal((await req(baseA, 'GET', `/audit/events?orgId=${seeded.org1.id}`, cB)).status, 403);

  const orgRes = await req(baseB, 'GET', `/audit/events?orgId=${seeded.org1.id}&limit=100`, cAdminOrg);
  assert.equal(orgRes.status, 200);
  const orgEvents = await orgRes.json();
  assert.ok(orgEvents.length > 0);
  assert.ok(orgEvents.every((e) => e.orgId === seeded.org1.id));
  assert.ok(
    orgEvents.some((e) => e.action === 'memory.org.create' || e.action === 'knowledge.publish'),
    'eventos esperados da org1 devem existir',
  );
  assert.ok(orgEvents.every((e) => e.actorLink !== undefined));

  const allRes = await req(baseA, 'GET', '/audit/events?limit=100', cSuper);
  assert.equal(allRes.status, 200);
  const allEvents = await allRes.json();
  assert.ok(Array.isArray(allEvents) && allEvents.length > 0);
  assert.ok(allEvents.some((e) => e.orgId === seeded.org1.id));
});

// ===================== EXCLUSÃO, TOMBSTONES E RECUPERAÇÃO =====================

test('HTTP PG: exclusão de memória pessoal conclui com tombstone único e é idempotente na outra instância', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const cB = await login(seeded.userB.phone);

  const createRes = await req(baseA, 'POST', '/memory/user', cA, { content: 'memoria para exclusao HTTP' });
  assert.equal(createRes.status, 201);
  const mem = await createRes.json();

  // Terceiro não pode solicitar exclusão.
  assert.equal(
    (await req(baseB, 'POST', '/deletion/request', cB, { subjectType: 'user_memory', subjectId: mem.id })).status,
    403,
  );
  assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));

  const delRes = await req(baseA, 'POST', '/deletion/request', cA, {
    subjectType: 'user_memory',
    subjectId: mem.id,
    reason: 'homologacao',
  });
  assert.equal(delRes.status, 201);
  const del = await delRes.json();
  assert.equal(del.status, 'completed');
  for (const field of ['subjectRef', 'subjectHash', 'subjectRefKeyVersion', 'subjectHashKeyVersion']) {
    assert.equal(del[field], undefined, `resposta não deve expor ${field}`);
  }

  const detailB = await req(baseB, 'GET', `/deletion/requests/${del.id}`, cA);
  assert.equal(detailB.status, 200);
  const detail = await detailB.json();
  assert.equal(detail.status, 'completed');
  for (const field of ['subjectRef', 'subjectHash', 'subjectRefKeyVersion', 'subjectHashKeyVersion']) {
    assert.equal(detail[field], undefined, `detalhe não deve expor ${field}`);
  }

  assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
  const tombstones = await prisma.deletionTombstone.findMany({ where: { deletionRequestId: del.id } });
  assert.equal(tombstones.length, 1);
  assert.equal(tombstones[0].subjectType, 'user_memory');

  // Reprocessar na instância B não duplica tombstone nem tentativas.
  const again = await req(baseB, 'POST', `/deletion/requests/${del.id}/process`, cA);
  assert.ok(again.ok);
  const againBody = await again.json();
  assert.equal(againBody.status, 'completed');
  assert.equal(againBody.attempts, del.attempts);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: del.id } }), 1);

  const listRes = await req(baseA, 'GET', '/deletion/requests', cA);
  assert.equal(listRes.status, 200);
  const row = (await listRes.json()).find((r) => r.id === del.id);
  assert.ok(row);
  assert.equal(row.subjectRef, undefined);
  assert.equal(row.subjectHash, undefined);
});

test('HTTP PG: exclusão de conversa criada em A é concluída na instância B', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const send = await req(baseA, 'POST', '/chat', cA, { message: 'conversa para exclusao' });
  assert.equal(send.status, 201);
  const convId = (await send.json()).conversationId;
  await prisma.message.create({
    data: { conversationId: convId, role: 'user', content: 'mensagem extra' },
  });

  const delRes = await req(baseB, 'POST', '/deletion/request', cA, {
    subjectType: 'conversation',
    subjectId: convId,
  });
  assert.equal(delRes.status, 201);
  const del = await delRes.json();
  assert.equal(del.status, 'completed');
  assert.equal(await prisma.conversation.count({ where: { id: convId } }), 0);
  assert.equal(await prisma.message.count({ where: { conversationId: convId } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: del.id } }), 1);
});

test('HTTP PG: falha de expurgo fica failed em A e a instância B recupera após remover o bloqueio', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const createRes = await req(baseA, 'POST', '/memory/user', cA, { content: 'memoria falha controlada' });
  assert.equal(createRes.status, 201);
  const mem = await createRes.json();
  const trig = `trg_http_fail_${Date.now()}`;

  try {
    await createFailDeleteTrigger(trig, 'UserMemory', mem.id);
    const delRes = await req(baseA, 'POST', '/deletion/request', cA, {
      subjectType: 'user_memory',
      subjectId: mem.id,
    });
    assert.equal(delRes.status, 201);
    const del = await delRes.json();
    assert.equal(del.status, 'failed');
    assert.equal(del.attempts, 1);
    assert.ok(del.lastError);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: del.id } }), 0);

    const row = await prisma.deletionRequest.findUnique({ where: { id: del.id } });
    if (row.subjectRef) sensitiveValues.push(row.subjectRef);
    if (row.subjectHash) sensitiveValues.push(row.subjectHash);

    await dropFailDeleteTrigger(trig, 'UserMemory');

    // Operação iniciada na instância A é recuperada pela instância B.
    const retry = await req(baseB, 'POST', `/deletion/requests/${del.id}/process`, cA);
    assert.ok(retry.ok, `instância B deveria recuperar, status=${retry.status}`);
    const body = await retry.json();
    assert.equal(body.status, 'completed');
    assert.equal(body.lastError, null);
    assert.equal(body.attempts, 2);
    assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: del.id } }), 1);
  } finally {
    await dropFailDeleteTrigger(trig, 'UserMemory');
  }
});

test('HTTP PG: lease abandonado de A é recuperado pela instância B', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const createRes = await req(baseA, 'POST', '/memory/user', cA, { content: 'memoria lease abandonado' });
  assert.equal(createRes.status, 201);
  const mem = await createRes.json();
  const trig = `trg_http_lease_${Date.now()}`;

  try {
    await createFailDeleteTrigger(trig, 'UserMemory', mem.id);
    const delRes = await req(baseA, 'POST', '/deletion/request', cA, {
      subjectType: 'user_memory',
      subjectId: mem.id,
    });
    assert.equal(delRes.status, 201);
    const del = await delRes.json();
    assert.equal(del.status, 'failed');

    await dropFailDeleteTrigger(trig, 'UserMemory');
    await prisma.deletionRequest.update({
      where: { id: del.id },
      data: {
        status: 'processing',
        processingStartedAt: new Date(Date.now() - 10 * 60 * 1000),
        processingToken: 'stale-token-http-pg',
      },
    });

    const retry = await req(baseB, 'POST', `/deletion/requests/${del.id}/process`, cA);
    assert.ok(retry.ok, `lease abandonado deveria ser recuperado, status=${retry.status}`);
    const body = await retry.json();
    assert.equal(body.status, 'completed');
    assert.equal(body.attempts, 2);
    assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: del.id } }), 1);
  } finally {
    await dropFailDeleteTrigger(trig, 'UserMemory');
  }
});

// ===================== CONCORRÊNCIA ENTRE INSTÂNCIAS =====================

test('HTTP PG: processamento concorrente da mesma exclusão em A e B gera um único tombstone', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const createRes = await req(baseA, 'POST', '/memory/user', cA, { content: 'memoria concorrencia HTTP' });
  assert.equal(createRes.status, 201);
  const mem = await createRes.json();
  const trig = `trg_http_conc_${Date.now()}`;

  try {
    await createFailDeleteTrigger(trig, 'UserMemory', mem.id);
    const delRes = await req(baseA, 'POST', '/deletion/request', cA, {
      subjectType: 'user_memory',
      subjectId: mem.id,
    });
    assert.equal(delRes.status, 201);
    const del = await delRes.json();
    assert.equal(del.status, 'failed');
    await dropFailDeleteTrigger(trig, 'UserMemory');

    const [r1, r2] = await Promise.all([
      req(baseA, 'POST', `/deletion/requests/${del.id}/process`, cA),
      req(baseB, 'POST', `/deletion/requests/${del.id}/process`, cA),
    ]);
    const statuses = [r1.status, r2.status];
    assert.ok(statuses.every((s) => s < 500), `sem 5xx: ${statuses}`);
    assert.ok(statuses.some((s) => s === 200 || s === 201), `ao menos um sucesso: ${statuses}`);
    assert.ok(statuses.every((s) => [200, 201, 409].includes(s)), `somente sucesso/409: ${statuses}`);

    const finalReq = await prisma.deletionRequest.findUnique({ where: { id: del.id } });
    assert.equal(finalReq.status, 'completed');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: del.id } }), 1);
    assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
  } finally {
    await dropFailDeleteTrigger(trig, 'UserMemory');
  }
});

test('HTTP PG: aprovações e publicações concorrentes em A e B geram uma única transição', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const cAdmin = await login(seeded.adminOrg.phone);

  const draftRes = await req(baseA, 'POST', '/governance/draft', cA, {
    orgId: seeded.org1.id,
    title: 'Concorrencia HTTP PG',
    content: 'conteudo concorrente',
  });
  assert.equal(draftRes.status, 201);
  const draft = await draftRes.json();
  assert.equal((await req(baseA, 'POST', `/governance/submit/${draft.id}`, cA)).status, 201);

  const [a1, a2] = await Promise.all([
    req(baseA, 'POST', `/governance/approve/${draft.id}`, cAdmin),
    req(baseB, 'POST', `/governance/approve/${draft.id}`, cAdmin),
  ]);
  const approveStatuses = [a1.status, a2.status];
  assert.ok(approveStatuses.every((s) => s < 500), `sem 5xx: ${approveStatuses}`);
  assert.equal(
    approveStatuses.filter((s) => s === 200 || s === 201).length,
    1,
    `exatamente uma aprovação: ${approveStatuses}`,
  );
  const approved = await prisma.sharedKnowledge.findUnique({ where: { id: draft.id } });
  assert.equal(approved.status, 'approved');
  assert.equal(
    await prisma.knowledgeVersion.count({ where: { knowledgeId: draft.id, changeType: 'approve' } }),
    1,
  );

  const [p1, p2] = await Promise.all([
    req(baseA, 'POST', `/governance/publish/${draft.id}`, cAdmin),
    req(baseB, 'POST', `/governance/publish/${draft.id}`, cAdmin),
  ]);
  const publishStatuses = [p1.status, p2.status];
  assert.ok(publishStatuses.every((s) => s < 500), `sem 5xx: ${publishStatuses}`);
  assert.equal(
    publishStatuses.filter((s) => s === 200 || s === 201).length,
    1,
    `exatamente uma publicação: ${publishStatuses}`,
  );
  const published = await prisma.sharedKnowledge.findUnique({ where: { id: draft.id } });
  assert.equal(published.status, 'published');
  assert.equal(
    await prisma.knowledgeVersion.count({ where: { knowledgeId: draft.id, changeType: 'publish' } }),
    1,
  );
});

// ===================== REINICIALIZAÇÃO, MIGRATIONS E LOGS =====================

test('HTTP PG: reinicialização da instância A preserva sessão e dados compartilhados', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const cB = await login(seeded.userB.phone);

  const memARes = await req(baseA, 'POST', '/memory/user', cA, { content: 'antes da reinicializacao A' });
  assert.equal(memARes.status, 201);
  const memA = await memARes.json();

  const memBRes = await req(baseB, 'POST', '/memory/user', cB, { content: 'criada em B' });
  assert.equal(memBRes.status, 201);
  const memB = await memBRes.json();

  const oldPid = serverA.pid;
  await killChild(serverA);
  serverA = null;

  // Instância B continua atendendo enquanto A está fora.
  assert.equal((await req(baseB, 'GET', '/auth/me', cA)).status, 200);

  const restarted = await startServer('A-reiniciada');
  serverA = restarted.child;
  portA = restarted.port;
  baseA = restarted.base;
  assert.notEqual(serverA.pid, oldPid);

  const me = await req(baseA, 'GET', '/auth/me', cA);
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.id, seeded.userA.id);

  const listA = await (await req(baseA, 'GET', '/memory/user', cA)).json();
  assert.ok(listA.some((m) => m.id === memA.id));

  const listForB = await (await req(baseA, 'GET', '/memory/user', cB)).json();
  assert.ok(listForB.some((m) => m.id === memB.id));

  const stillB = await req(baseB, 'GET', '/auth/me', cA);
  assert.equal(stillB.status, 200);
});

async function killHard(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; resolve(); };
    child.once('exit', finish);
    try { child.kill('SIGKILL'); } catch { finish(); return; }
    setTimeout(finish, 2000);
  });
}

test('HTTP PG: SIGKILL da instância A deixa a instância B operacional', { skip: !RUN }, async () => {
  const before = await fetchWithRetry(`${baseB}/api/health`);
  assert.equal(before.status, 200);

  const oldPid = serverA.pid;
  await killHard(serverA);
  serverA = null;
  assert.ok(true);

  // Instância B continua atendendo após a morte abrupta de A.
  const after = await fetchWithRetry(`${baseB}/api/health`);
  assert.equal(after.status, 200);

  const restarted = await startServer('A-sigkill');
  serverA = restarted.child;
  portA = restarted.port;
  baseA = restarted.base;
  assert.notEqual(serverA.pid, oldPid);
  assert.equal((await fetchWithRetry(`${baseA}/api/health`)).status, 200);
});

test('HTTP PG: lease abandonado após SIGKILL é recuperado pela instância B', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const createRes = await req(baseA, 'POST', '/memory/user', cA, { content: 'memoria sigkill lease' });
  assert.equal(createRes.status, 201);
  const mem = await createRes.json();
  const trig = `trg_http_sigkill_${Date.now()}`;

  try {
    await createFailDeleteTrigger(trig, 'UserMemory', mem.id);
    const delRes = await req(baseA, 'POST', '/deletion/request', cA, {
      subjectType: 'user_memory',
      subjectId: mem.id,
    });
    assert.equal(delRes.status, 201);
    const del = await delRes.json();
    assert.equal(del.status, 'failed');

    await dropFailDeleteTrigger(trig, 'UserMemory');
    // Simula lease abandonado deixado por uma instância morta abruptamente.
    await prisma.deletionRequest.update({
      where: { id: del.id },
      data: {
        status: 'processing',
        processingStartedAt: new Date(Date.now() - 10 * 60 * 1000),
        processingToken: 'stale-token-sigkill',
      },
    });

    // Encerra abruptamente a instância A enquanto o lease está abandonado.
    await killHard(serverA);
    serverA = null;

    // Instância B recupera o lease e conclui sem duplicidade.
    const retry = await req(baseB, 'POST', `/deletion/requests/${del.id}/process`, cA);
    assert.ok(retry.ok, `instância B deveria recuperar, status=${retry.status}`);
    const body = await retry.json();
    assert.equal(body.status, 'completed');
    assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: del.id } }), 1);

    const restarted = await startServer('A-sigkill-lease');
    serverA = restarted.child;
    portA = restarted.port;
    baseA = restarted.base;
    assert.equal((await fetchWithRetry(`${baseA}/api/health`)).status, 200);
  } finally {
    await dropFailDeleteTrigger(trig, 'UserMemory');
  }
});

test('HTTP PG: sessão permanece válida após reinício abrupto e não duplica processamento', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const memRes = await req(baseA, 'POST', '/memory/user', cA, { content: 'antes do sigkill' });
  assert.equal(memRes.status, 201);
  const mem = await memRes.json();

  const delRes = await req(baseA, 'POST', '/deletion/request', cA, {
    subjectType: 'user_memory',
    subjectId: mem.id,
  });
  assert.equal(delRes.status, 201);
  const del = await delRes.json();
  assert.equal(del.status, 'completed');
  const tombstonesBefore = await prisma.deletionTombstone.count({ where: { deletionRequestId: del.id } });
  assert.equal(tombstonesBefore, 1);

  // Mata a instância A abruptamente e reinicia.
  await killHard(serverA);
  serverA = null;
  const restarted = await startServer('A-sigkill-sessao');
  serverA = restarted.child;
  portA = restarted.port;
  baseA = restarted.base;

  // Sessão continua válida na instância B e na reiniciada.
  assert.equal((await req(baseB, 'GET', '/auth/me', cA)).status, 200);
  assert.equal((await req(baseA, 'GET', '/auth/me', cA)).status, 200);

  // Reprocessar não duplica tombstone.
  const again = await req(baseB, 'POST', `/deletion/requests/${del.id}/process`, cA);
  assert.ok(again.ok);
  const againBody = await again.json();
  assert.equal(againBody.status, 'completed');
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: del.id } }), 1);
});

test('HTTP PG: governança em andamento sob SIGKILL não corrompe estado e B conclui', { skip: !RUN }, async () => {
  const cA = await login(seeded.userA.phone);
  const cAdmin = await login(seeded.adminOrg.phone);

  const draftRes = await req(baseA, 'POST', '/governance/draft', cA, {
    orgId: seeded.org1.id,
    title: 'Governanca SIGKILL HTTP',
    content: 'conteudo sigkill',
  });
  assert.equal(draftRes.status, 201);
  const draft = await draftRes.json();
  assert.equal((await req(baseA, 'POST', `/governance/submit/${draft.id}`, cA)).status, 201);

  // Encerra abruptamente a instância A durante a aprovação/publicação.
  await killHard(serverA);
  serverA = null;

  // Instância B conclui a aprovação e a publicação sem duplicar versões.
  assert.equal((await req(baseB, 'POST', `/governance/approve/${draft.id}`, cAdmin)).status, 201);
  assert.equal((await req(baseB, 'POST', `/governance/publish/${draft.id}`, cAdmin)).status, 201);
  const published = await prisma.sharedKnowledge.findUnique({ where: { id: draft.id } });
  assert.equal(published.status, 'published');
  assert.equal(await prisma.knowledgeVersion.count({ where: { knowledgeId: draft.id, changeType: 'approve' } }), 1);
  assert.equal(await prisma.knowledgeVersion.count({ where: { knowledgeId: draft.id, changeType: 'publish' } }), 1);

  const restarted = await startServer('A-sigkill-gov');
  serverA = restarted.child;
  portA = restarted.port;
  baseA = restarted.base;
  assert.equal((await fetchWithRetry(`${baseA}/api/health`)).status, 200);
});

test('HTTP PG: migrations sem pendências e triggers de integridade ativos', { skip: !RUN }, async () => {
  const out = execFileSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'status', '--schema', 'prisma/postgresql/schema.prisma'],
    { cwd: BACKEND, env: { ...process.env, DATABASE_URL: PG_URL }, encoding: 'utf8' },
  );
  assert.ok(/up to date|No pending/i.test(out), out);

  const rows = await prisma.$queryRawUnsafe(
    `SELECT tgname FROM pg_trigger WHERE tgname IN ('memory_version_integrity_insert','audit_event_no_update','audit_event_no_delete')`,
  );
  const names = rows.map((r) => r.tgname);
  for (const name of ['memory_version_integrity_insert', 'audit_event_no_update', 'audit_event_no_delete']) {
    assert.ok(names.includes(name), `trigger ausente: ${name}`);
  }

  const migrationRows = await prisma.$queryRawUnsafe(
    `SELECT COUNT(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`,
  );
  assert.ok(Number(migrationRows[0].count) >= 2);

  let blocked = false;
  try {
    await prisma.$executeRawUnsafe(
      `UPDATE "AuditEvent" SET action = 'tampered' WHERE id = (SELECT id FROM "AuditEvent" LIMIT 1)`,
    );
  } catch {
    blocked = true;
  }
  assert.equal(blocked, true, 'trigger append-only deve bloquear UPDATE em AuditEvent');
  assert.ok((await prisma.auditEvent.count()) > 0);
});

test('HTTP PG: logs das instâncias não expõem dados sensíveis', { skip: !RUN }, async () => {
  const allLogs = logs.join('\n');
  assert.ok(allLogs.includes('Backend TributAI ouvindo'), 'logs das instâncias devem registrar o início');
  assert.ok(allLogs.includes('[A]'));
  assert.ok(allLogs.includes('[B]'));

  for (const secret of sensitiveValues) {
    if (!secret || secret.length < 5) continue;
    assert.ok(!allLogs.includes(secret), `log não deve conter dado sensível (${secret.slice(0, 4)}...)`);
  }
  assert.ok(!allLogs.includes(PASSWORD));
  assert.ok(!allLogs.includes(HMAC_KEY));
  assert.ok(!allLogs.includes(ENCRYPTION_KEY));
  assert.ok(!allLogs.includes(PG_URL));
  assert.ok(!/tributai_session=/.test(allLogs));
  assert.ok(!allLogs.includes('123.456.789-09'));
  assert.ok(!allLogs.includes('pessoa@exemplo.com'));
});
