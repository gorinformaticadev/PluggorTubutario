import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '../node_modules/@prisma/client/index.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LlmService } from '../dist/llm/llm.service.js';
import { DeletionService } from '../dist/deletion/deletion.service.js';
import { OrganizationsService } from '../dist/organizations/organizations.service.js';
import { AuditService } from '../dist/audit/audit.service.js';

const BACKEND = path.resolve('.');
let TMP_DIR = '';
let DB_PATH = '';
let prisma = null;
let phoneCounter = 0;

const ORIGINAL_DELETION_ENV = {};
const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitUntil(fn, timeoutMs = 3000) {
  const start = Date.now();
  while (!fn()) {
    if (Date.now() - start > timeoutMs) throw new Error('timeout aguardando condição');
    await sleep(5);
  }
}

function snapshotEnv(prefixes) {
  const snap = {};
  for (const k of Object.keys(process.env)) {
    if (prefixes.some((p) => k.startsWith(p))) snap[k] = process.env[k];
  }
  return snap;
}

function restoreEnv(snap, prefixes) {
  for (const k of Object.keys(process.env)) {
    if (prefixes.some((p) => k.startsWith(p))) delete process.env[k];
  }
  for (const [k, v] of Object.entries(snap)) process.env[k] = v;
}

const LLM_PREFIXES = ['LLM_', 'OLLAMA_'];
const DEL_PREFIXES = ['DELETION_'];

const LLM_ENV_KEYS = ['LLM_MAX_CONCURRENCY', 'LLM_MAX_QUEUE', 'LLM_TIMEOUT_MS', 'LLM_EMBED_TIMEOUT_MS'];

function setLlmEnv(values) {
  const snap = snapshotEnv(LLM_PREFIXES);
  for (const k of LLM_ENV_KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return snap;
}

function setDeletionEnv(values) {
  const snap = snapshotEnv(DEL_PREFIXES);
  for (const k of Object.keys(process.env)) {
    if (k.startsWith('DELETION_')) delete process.env[k];
  }
  process.env.NODE_ENV = 'test';
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return snap;
}

function makeDeletionService(env) {
  setDeletionEnv(env);
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  return new DeletionService(prisma, orgs, audit);
}

function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function okJson(obj) {
  return { ok: true, status: 200, json: async () => obj };
}

before(async () => {
  for (const k of Object.keys(process.env)) {
    if (k.startsWith('DELETION_')) ORIGINAL_DELETION_ENV[k] = process.env[k];
  }
  TMP_DIR = mkdtempSync(path.join(tmpdir(), 'tributai-unit-'));
  DB_PATH = path.join(TMP_DIR, 'test.db');
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: `file:${DB_PATH}` },
    stdio: 'ignore',
  });
  prisma = new PrismaClient({ datasources: { db: { url: `file:${DB_PATH}` } } });
});

after(async () => {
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
  restoreEnv(ORIGINAL_DELETION_ENV, DEL_PREFIXES);
  if (ORIGINAL_NODE_ENV === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = ORIGINAL_NODE_ENV;
});

async function createUser() {
  phoneCounter++;
  return prisma.user.create({
    data: { phone: `unit-${Date.now()}-${phoneCounter}`, passwordHash: 'x', role: 'USER', active: true },
  });
}

async function createMemory(ownerUserId, originOrgId = null) {
  return prisma.userMemory.create({
    data: { ownerUserId, originOrgId, content: 'conteudo memoria unit' },
  });
}

async function createFailingDeletion(svc, userId, memId, orgId = null) {
  const trigger = `trg_unit_${memId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const safeId = String(memId).replace(/'/g, "''");
  await prisma.$executeRawUnsafe(
    `CREATE TRIGGER "${trigger}" BEFORE DELETE ON "UserMemory" WHEN old.id = '${safeId}' BEGIN SELECT RAISE(ABORT, 'fault injected unit'); END;`,
  );
  try {
    const req = await svc.requestDeletion(userId, orgId, 'user_memory', memId);
    return { req, trigger };
  } catch (e) {
    await dropTrigger(trigger);
    throw e;
  }
}

async function dropTrigger(name) {
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${name}"`);
}

// ===================== LLM CONCORRÊNCIA =====================

test('LLM: maxConcurrency nunca ultrapassado e vaga é transferida diretamente', async () => {
  const snap = setLlmEnv({ LLM_MAX_CONCURRENCY: '2', LLM_MAX_QUEUE: '10', LLM_TIMEOUT_MS: '5000', LLM_EMBED_TIMEOUT_MS: '5000' });
  const svc = new LlmService();
  const deferreds = [];
  let active = 0;
  let maxActive = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = () => {
    const d = makeDeferred();
    deferreds.push(d);
    active++;
    maxActive = Math.max(maxActive, active);
    d.promise.then(
      () => {
        active--;
      },
      () => {
        active--;
      },
    );
    return d.promise;
  };
  try {
    const ps = Array.from({ length: 5 }, (_, i) => svc.generate(`p${i}`, { retries: 0 }));
    await waitUntil(() => deferreds.length === 2);
    await sleep(10);
    assert.equal(deferreds.length, 2, 'somente maxConcurrency requisições iniciam');
    assert.equal(active, 2);
    for (let i = 0; i < 5; i++) {
      await waitUntil(() => deferreds.length > i);
      deferreds[i].resolve(okJson({ response: `r${i}` }));
      await sleep(10);
    }
    const results = await Promise.all(ps);
    assert.deepEqual(results, ['r0', 'r1', 'r2', 'r3', 'r4']);
    assert.equal(maxActive, 2, 'maxConcurrency nunca ultrapassado');
    assert.equal(deferreds.length, 5);
    assert.equal(svc.active, 0);
  } finally {
    globalThis.fetch = origFetch;
    restoreEnv(snap, LLM_PREFIXES);
  }
});

test('LLM: fila respeita maxQueue e fila cheia rejeita imediatamente', async () => {
  const snap = setLlmEnv({ LLM_MAX_CONCURRENCY: '1', LLM_MAX_QUEUE: '1', LLM_TIMEOUT_MS: '5000' });
  const svc = new LlmService();
  const deferreds = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = () => {
    const d = makeDeferred();
    deferreds.push(d);
    return d.promise;
  };
  try {
    const p1 = svc.generate('a', { retries: 0 });
    await waitUntil(() => deferreds.length === 1);
    const p2 = svc.generate('b', { retries: 0 });
    await sleep(5);
    assert.equal(svc.queue.length, 1, 'segunda requisição deve ficar na fila');
    await assert.rejects(() => svc.generate('c', { retries: 0 }), /LLM queue full/);
    assert.equal(deferreds.length, 1, 'requisição rejeitada não deve chamar fetch');
    deferreds[0].resolve(okJson({ response: 'a' }));
    await waitUntil(() => deferreds.length === 2);
    assert.equal(svc.active, 1, 'vaga transferida sem exceder concorrência');
    deferreds[1].resolve(okJson({ response: 'b' }));
    assert.equal(await p1, 'a');
    assert.equal(await p2, 'b');
    assert.equal(svc.active, 0);
  } finally {
    globalThis.fetch = origFetch;
    restoreEnv(snap, LLM_PREFIXES);
  }
});

test('LLM: fila com maxQueue=0 rejeita quando ocupado e recupera após liberar', async () => {
  const snap = setLlmEnv({ LLM_MAX_CONCURRENCY: '1', LLM_MAX_QUEUE: '0', LLM_TIMEOUT_MS: '5000' });
  const svc = new LlmService();
  const deferreds = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = () => {
    const d = makeDeferred();
    deferreds.push(d);
    return d.promise;
  };
  try {
    const p1 = svc.generate('a', { retries: 0 });
    await waitUntil(() => deferreds.length === 1);
    await assert.rejects(() => svc.generate('b', { retries: 0 }), /LLM queue full/);
    deferreds[0].resolve(okJson({ response: 'a' }));
    assert.equal(await p1, 'a');
    assert.equal(svc.active, 0);
    const p3 = svc.generate('c', { retries: 0 });
    await waitUntil(() => deferreds.length === 2);
    deferreds[1].resolve(okJson({ response: 'c' }));
    assert.equal(await p3, 'c');
    assert.equal(svc.active, 0);
  } finally {
    globalThis.fetch = origFetch;
    restoreEnv(snap, LLM_PREFIXES);
  }
});

test('LLM: liberação após resposta HTTP de erro, falha de rede e nova requisição adquire vaga', async () => {
  const snap = setLlmEnv({ LLM_MAX_CONCURRENCY: '1', LLM_MAX_QUEUE: '2', LLM_TIMEOUT_MS: '5000' });
  const svc = new LlmService();
  const origFetch = globalThis.fetch;
  const calls = [];
  let attempt = 0;
  globalThis.fetch = () => {
    attempt++;
    calls.push(attempt);
    if (attempt === 1) return Promise.resolve({ ok: false, status: 503, json: async () => ({}) });
    if (attempt === 2) return Promise.reject(new Error('network down'));
    return Promise.resolve(okJson({ response: 'ok-after-fail' }));
  };
  try {
    await assert.rejects(() => svc.generate('x', { retries: 0 }), /HTTP 503/);
    assert.equal(svc.active, 0, 'vaga liberada após HTTP erro');
    await assert.rejects(() => svc.generate('y', { retries: 0 }), /Ollama indisponível/);
    assert.equal(svc.active, 0, 'vaga liberada após falha de rede');
    assert.equal(await svc.generate('z', { retries: 0 }), 'ok-after-fail');
    assert.equal(svc.active, 0);
  } finally {
    globalThis.fetch = origFetch;
    restoreEnv(snap, LLM_PREFIXES);
  }
});

test('LLM: liberação após timeout em generate e embed; nova requisição adquire vaga', async () => {
  const snap = setLlmEnv({ LLM_MAX_CONCURRENCY: '1', LLM_MAX_QUEUE: '2', LLM_TIMEOUT_MS: '5000', LLM_EMBED_TIMEOUT_MS: '50' });
  const svc = new LlmService();
  const origFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (url, opts) => {
    calls++;
    if (calls === 1 || calls === 2) {
      return new Promise((_, reject) => {
        const signal = opts?.signal;
        const abort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort);
      });
    }
    return Promise.resolve(okJson({ response: 'after-timeout', embedding: [0.1, 0.2] }));
  };
  try {
    await assert.rejects(() => svc.generate('x', { retries: 0, timeoutMs: 50 }), /Ollama indisponível/);
    assert.equal(svc.active, 0, 'vaga liberada após timeout de generate');
    const emb = await svc.embed('texto', 'nomic-embed-text');
    assert.equal(emb, null);
    assert.equal(svc.active, 0, 'vaga liberada após timeout de embed');
    assert.equal(await svc.generate('z', { retries: 0 }), 'after-timeout');
    assert.equal(svc.active, 0);
  } finally {
    globalThis.fetch = origFetch;
    restoreEnv(snap, LLM_PREFIXES);
  }
});

test('LLM: concorrência combinada entre generate, chat e embed', async () => {
  const snap = setLlmEnv({ LLM_MAX_CONCURRENCY: '2', LLM_MAX_QUEUE: '10', LLM_TIMEOUT_MS: '5000', LLM_EMBED_TIMEOUT_MS: '5000' });
  const svc = new LlmService();
  const deferreds = [];
  let active = 0;
  let maxActive = 0;
  const origFetch = globalThis.fetch;
  const payloadFor = (url) => {
    if (String(url).includes('/api/generate')) return okJson({ response: 'gen' });
    if (String(url).includes('/api/chat')) return okJson({ message: { content: 'chat' } });
    return okJson({ embedding: [1, 2, 3] });
  };
  globalThis.fetch = (url) => {
    const d = makeDeferred();
    d.url = String(url);
    deferreds.push(d);
    active++;
    maxActive = Math.max(maxActive, active);
    d.promise.then(
      () => {
        active--;
      },
      () => {
        active--;
      },
    );
    return d.promise;
  };
  try {
    const pGen = svc.generate('g', { retries: 0 });
    const pChat = svc.chat([{ role: 'user', content: 'oi' }]);
    const pEmb = svc.embed('texto', 'nomic-embed-text');
    await waitUntil(() => deferreds.length === 2);
    await sleep(10);
    assert.equal(svc.active, 2, 'no máximo duas operações combinadas ativas');
    deferreds[0].resolve(payloadFor(deferreds[0].url));
    await waitUntil(() => deferreds.length === 3);
    assert.equal(svc.active, 2, 'vaga transferida ao item da fila');
    deferreds[1].resolve(payloadFor(deferreds[1].url));
    deferreds[2].resolve(payloadFor(deferreds[2].url));
    const [gen, chat, emb] = await Promise.all([pGen, pChat, pEmb]);
    assert.equal(gen, 'gen');
    assert.equal(chat, 'chat');
    assert.deepEqual(emb, [1, 2, 3]);
    assert.equal(maxActive, 2);
    assert.equal(svc.active, 0);
  } finally {
    globalThis.fetch = origFetch;
    restoreEnv(snap, LLM_PREFIXES);
  }
});

test('LLM: configurações malformadas não são aceitas como inteiro parcial', () => {
  const snap = setLlmEnv({
    LLM_MAX_CONCURRENCY: '1abc',
    LLM_MAX_QUEUE: '5x',
    LLM_TIMEOUT_MS: '30seg',
    LLM_EMBED_TIMEOUT_MS: '-1',
  });
  try {
    const bad = new LlmService();
    assert.equal(bad.maxConcurrency, 2, '1abc deve cair no padrão 2');
    assert.equal(bad.maxQueue, 10, '5x deve cair no padrão 10');
    assert.equal(bad.configuredTimeoutMs, null, '30seg deve cair no padrão');
    assert.equal(bad.embedTimeoutMs, 30000, '-1 deve cair no padrão');
    assert.equal(bad.configuredTimeoutMs, null);

    const snap2 = setLlmEnv({ LLM_MAX_CONCURRENCY: '3', LLM_MAX_QUEUE: '0', LLM_TIMEOUT_MS: '1234', LLM_EMBED_TIMEOUT_MS: '2500' });
    try {
      const good = new LlmService();
      assert.equal(good.maxConcurrency, 3);
      assert.equal(good.maxQueue, 0);
      assert.equal(good.configuredTimeoutMs, 1234);
      assert.equal(good.embedTimeoutMs, 2500);
    } finally {
      restoreEnv(snap2, LLM_PREFIXES);
    }
  } finally {
    restoreEnv(snap, LLM_PREFIXES);
  }
});

// ===================== ROTAÇÃO DE CHAVES / FAIL CLOSED =====================

const HMAC1 = 'h'.repeat(40);
const ENC1 = 'e'.repeat(40);
const HMAC2 = 'H'.repeat(40);
const ENC2 = 'E'.repeat(40);

test('Exclusão rotação: HMAC e criptografia independentes, versão antiga processada e nova solicitação com chave ativa', async () => {
  const user = await createUser();
  const mem = await createMemory(user.id);
  const svc1 = makeDeletionService({
    DELETION_HMAC_KEY: HMAC1,
    DELETION_ENCRYPTION_KEY: ENC1,
    DELETION_ACTIVE_KEY_VERSION: 'hmac-sha256-v1',
    DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: 'aes-256-gcm-v1',
  });
  assert.equal(svc1.keyForVersion('hmac-sha256-v1'), HMAC1);
  assert.equal(svc1.encryptionKeyForVersion('aes-256-gcm-v1'), ENC1);
  assert.notEqual(HMAC1, ENC1);

  const { req, trigger } = await createFailingDeletion(svc1, user.id, mem.id);
  try {
    assert.equal(req.status, 'failed');
    const stored1 = await prisma.deletionRequest.findUnique({ where: { id: req.id } });
    assert.equal(stored1.subjectRefKeyVersion, 'aes-256-gcm-v1');
    assert.equal(stored1.subjectHashKeyVersion, 'hmac-sha256-v1');
    assert.equal(req.subjectRef, undefined, 'subjectRef não deve ser exposto');
    assert.equal(req.subjectHash, undefined, 'subjectHash não deve ser exposto');
  } finally {
    await dropTrigger(trigger);
  }

  const svc2 = makeDeletionService({
    DELETION_HMAC_KEY: HMAC2,
    DELETION_ENCRYPTION_KEY: ENC2,
    DELETION_ACTIVE_KEY_VERSION: 'hmac-sha256-v2',
    DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: 'aes-256-gcm-v2',
    DELETION_HMAC_KEY_V1: HMAC1,
    DELETION_ENCRYPTION_KEY_V1: ENC1,
  });
  assert.equal(svc2.keyForVersion('hmac-sha256-v1'), HMAC1);
  assert.equal(svc2.encryptionKeyForVersion('aes-256-gcm-v1'), ENC1);
  assert.equal(svc2.keyForVersion('hmac-sha256-v2'), HMAC2);
  assert.equal(svc2.encryptionKeyForVersion('aes-256-gcm-v2'), ENC2);

  const processed = await svc2.processRequest(user.id, req.id);
  assert.equal(processed.status, 'completed');
  assert.equal(processed.lastError, null);
  assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
  const tomb = await prisma.deletionTombstone.findFirst({ where: { deletionRequestId: req.id } });
  assert.ok(tomb);
  assert.equal(tomb.keyVersion, 'hmac-sha256-v1');

  const mem2 = await createMemory(user.id);
  const req2 = await svc2.requestDeletion(user.id, null, 'user_memory', mem2.id);
  assert.equal(req2.status, 'completed');
  const stored2 = await prisma.deletionRequest.findUnique({ where: { id: req2.id } });
  assert.equal(stored2.subjectRefKeyVersion, 'aes-256-gcm-v2');
  assert.equal(stored2.subjectHashKeyVersion, 'hmac-sha256-v2');
  assert.equal(req2.subjectRef, undefined, 'subjectRef não deve ser exposto');
  assert.equal(req2.subjectHash, undefined, 'subjectHash não deve ser exposto');
  const tomb2 = await prisma.deletionTombstone.findFirst({ where: { deletionRequestId: req2.id } });
  assert.ok(tomb2);
  assert.equal(tomb2.keyVersion, 'hmac-sha256-v2');
});

test('Exclusão rotação: nomenclatura das variáveis de versão é consistente e versão desconhecida não usa fallback', () => {
  const hmac3 = 'j'.repeat(40);
  const enc3 = 'k'.repeat(40);
  const hmac4 = 'l'.repeat(40);
  const enc4 = 'm'.repeat(40);
  const snap = setDeletionEnv({
    DELETION_HMAC_KEY: hmac3,
    DELETION_ENCRYPTION_KEY: enc3,
    DELETION_ACTIVE_KEY_VERSION: 'v3',
    DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: 'v3',
    DELETION_HMAC_KEY_V4: hmac4,
    DELETION_ENCRYPTION_KEY_V4: enc4,
  });
  try {
    const audit = new AuditService(prisma);
    const orgs = new OrganizationsService(prisma, audit);
    const svc = new DeletionService(prisma, orgs, audit);
    assert.equal(svc.keyForVersion('hmac-sha256-v3'), hmac3);
    assert.equal(svc.keyForVersion('v4'), hmac4);
    assert.equal(svc.keyForVersion('V4'), hmac4);
    assert.equal(svc.encryptionKeyForVersion('aes-256-gcm-v3'), enc3);
    assert.equal(svc.encryptionKeyForVersion('V4'), enc4);
    assert.throws(() => svc.hmacSubject('user_memory', 'x', 'hmac-sha256-v99'), /indisponível/);
    assert.throws(() => svc.encryptionKeyBuffer('aes-256-gcm-v99'), /indisponível/);
  } finally {
    restoreEnv(snap, DEL_PREFIXES);
  }
});

test('Exclusão fail closed: chave antiga de criptografia ausente bloqueia sem usar chave ativa', async () => {
  const user = await createUser();
  const mem = await createMemory(user.id);
  const svc1 = makeDeletionService({
    DELETION_HMAC_KEY: HMAC1,
    DELETION_ENCRYPTION_KEY: ENC1,
    DELETION_ACTIVE_KEY_VERSION: 'hmac-sha256-v1',
    DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: 'aes-256-gcm-v1',
  });
  const { req, trigger } = await createFailingDeletion(svc1, user.id, mem.id);
  try {
    // ativo v2 sem chave antiga no keyring
    const svc2 = makeDeletionService({
      DELETION_HMAC_KEY: HMAC2,
      DELETION_ENCRYPTION_KEY: ENC2,
      DELETION_ACTIVE_KEY_VERSION: 'hmac-sha256-v2',
      DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: 'aes-256-gcm-v2',
    });
    await assert.rejects(
      () => svc2.processRequest(user.id, req.id),
      (err) => {
        assert.equal(err.getStatus?.(), 403);
        assert.equal(err.message, 'Não foi possível validar a solicitação de exclusão.');
        return true;
      },
    );
    const updated = await prisma.deletionRequest.findUnique({ where: { id: req.id } });
    assert.notEqual(updated.status, 'completed');
    assert.equal(updated.status, 'failed');
    assert.equal(updated.lastError, 'chave de criptografia indisponivel');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: req.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));
  } finally {
    await dropTrigger(trigger);
  }
});

test('Exclusão fail closed: chave antiga de HMAC ausente bloqueia após decifrar', async () => {
  const user = await createUser();
  const mem = await createMemory(user.id);
  const svc1 = makeDeletionService({
    DELETION_HMAC_KEY: HMAC1,
    DELETION_ENCRYPTION_KEY: ENC1,
    DELETION_ACTIVE_KEY_VERSION: 'hmac-sha256-v1',
    DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: 'aes-256-gcm-v1',
  });
  const { req, trigger } = await createFailingDeletion(svc1, user.id, mem.id);
  try {
    // criptografia antiga disponível, HMAC antigo ausente
    const svc2 = makeDeletionService({
      DELETION_HMAC_KEY: HMAC2,
      DELETION_ENCRYPTION_KEY: ENC2,
      DELETION_ACTIVE_KEY_VERSION: 'hmac-sha256-v2',
      DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: 'aes-256-gcm-v2',
      DELETION_ENCRYPTION_KEY_V1: ENC1,
    });
    await assert.rejects(
      () => svc2.processRequest(user.id, req.id),
      (err) => {
        assert.equal(err.getStatus?.(), 403);
        return true;
      },
    );
    const updated = await prisma.deletionRequest.findUnique({ where: { id: req.id } });
    assert.equal(updated.status, 'failed');
    assert.equal(updated.lastError, 'versao de chave hmac indisponivel');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: req.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));
  } finally {
    await dropTrigger(trigger);
  }
});

test('Exclusão fail closed: subjectRef e subjectHash adulterados bloqueiam com erro sanitizado', async () => {
  const user = await createUser();
  const mem = await createMemory(user.id);
  const svc = makeDeletionService({
    DELETION_HMAC_KEY: HMAC1,
    DELETION_ENCRYPTION_KEY: ENC1,
    DELETION_ACTIVE_KEY_VERSION: 'hmac-sha256-v1',
    DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: 'aes-256-gcm-v1',
  });

  const first = await createFailingDeletion(svc, user.id, mem.id);
  try {
    await dropTrigger(first.trigger);
    await prisma.deletionRequest.update({
      where: { id: first.req.id },
      data: { subjectRef: Buffer.from('conteudo adulterado invalido para payload').toString('base64') },
    });
    await assert.rejects(() => svc.processRequest(user.id, first.req.id), (err) => err.getStatus?.() === 403);
    const updated = await prisma.deletionRequest.findUnique({ where: { id: first.req.id } });
    assert.equal(updated.status, 'failed');
    assert.equal(updated.lastError, 'falha ao decifrar referencia');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: first.req.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));
  } finally {
    await dropTrigger(first.trigger);
  }

  const second = await createFailingDeletion(svc, user.id, mem.id);
  try {
    await dropTrigger(second.trigger);
    await prisma.deletionRequest.update({
      where: { id: second.req.id },
      data: { subjectHash: 'f'.repeat(64) },
    });
    await assert.rejects(() => svc.processRequest(user.id, second.req.id), (err) => err.getStatus?.() === 403);
    const updated = await prisma.deletionRequest.findUnique({ where: { id: second.req.id } });
    assert.equal(updated.status, 'failed');
    assert.equal(updated.lastError, 'integridade do subjectHash invalida');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: second.req.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));
  } finally {
    await dropTrigger(second.trigger);
  }
});

test('Exclusão lease: processamento ativo de outra execução impede claim; lease abandonado é recuperado', async () => {
  const user = await createUser();
  const mem = await createMemory(user.id);
  const svc = makeDeletionService({
    DELETION_HMAC_KEY: HMAC1,
    DELETION_ENCRYPTION_KEY: ENC1,
    DELETION_ACTIVE_KEY_VERSION: 'hmac-sha256-v1',
    DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: 'aes-256-gcm-v1',
  });
  const { req, trigger } = await createFailingDeletion(svc, user.id, mem.id);
  try {
    await dropTrigger(trigger);
    await prisma.deletionRequest.update({
      where: { id: req.id },
      data: { status: 'processing', processingStartedAt: new Date(), processingToken: 'other-worker' },
    });
    await assert.rejects(
      () => svc.processRequest(user.id, req.id),
      (err) => {
        assert.equal(err.getStatus?.(), 409);
        return true;
      },
    );
    const locked = await prisma.deletionRequest.findUnique({ where: { id: req.id } });
    assert.equal(locked.status, 'processing');
    assert.equal(locked.processingToken, 'other-worker');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: req.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));

    await prisma.deletionRequest.update({
      where: { id: req.id },
      data: { processingStartedAt: new Date(Date.now() - 10 * 60 * 1000) },
    });
    const done = await svc.processRequest(user.id, req.id);
    assert.equal(done.status, 'completed');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: req.id } }), 1);
    assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
  } finally {
    await dropTrigger(trigger);
  }
});
