import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '../node_modules/@prisma/client/index.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DeletionService } from '../dist/deletion/deletion.service.js';
import { OrganizationsService } from '../dist/organizations/organizations.service.js';
import { AuditService } from '../dist/audit/audit.service.js';

const BACKEND = path.resolve('.');
const ENV = {
  DELETION_HMAC_KEY: 'a'.repeat(40),
  DELETION_ENCRYPTION_KEY: 'b'.repeat(40),
  DELETION_ACTIVE_KEY_VERSION: 'hmac-sha256-v1',
  DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: 'aes-256-gcm-v1',
};

let TMP_DIR = '';
let DB_PATH = '';
let prisma = null;
let counter = 0;
const ORIGINAL_ENV = {};
const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

function makeService(prismaClient = prisma) {
  for (const k of Object.keys(process.env)) {
    if (k.startsWith('DELETION_')) delete process.env[k];
  }
  process.env.NODE_ENV = 'test';
  Object.assign(process.env, ENV);
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  return new DeletionService(prismaClient, orgs, audit);
}

function makeFlakyPrisma(base, hooks) {
  const cache = new Map();
  const wrapDelegate = (name) =>
    new Proxy(base[name], {
      get(target, prop) {
        const value = target[prop];
        if (typeof value !== 'function') return value;
        return (...args) => {
          const hook = hooks[name]?.[prop];
          if (hook) {
            const result = hook(...args);
            if (result === 'throw') throw new Error(`injected ${name}.${String(prop)} failure`);
          }
          return value.apply(target, args);
        };
      },
    });
  return new Proxy(base, {
    get(target, prop) {
      if (hooks[prop]) {
        if (!cache.has(prop)) cache.set(prop, wrapDelegate(prop));
        return cache.get(prop);
      }
      const value = target[prop];
      if (typeof value === 'function') return value.bind(target);
      return value;
    },
  });
}

function failOnce(predicate = () => true) {
  let used = false;
  return (...args) => {
    if (!used && predicate(...args)) {
      used = true;
      return 'throw';
    }
    return undefined;
  };
}

function safeId(id) {
  return String(id).replace(/'/g, "''");
}

async function dropTrigger(name) {
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${name}"`);
}

async function createUser(role = 'USER') {
  counter++;
  return prisma.user.create({
    data: { phone: `u0552-${Date.now()}-${counter}`, passwordHash: 'x', role, active: true },
  });
}

async function createOrg(name) {
  counter++;
  return prisma.organization.create({ data: { name, slug: `org-0552-${Date.now()}-${counter}` } });
}

async function createPersonalMemory(ownerUserId, originOrgId = null) {
  return prisma.userMemory.create({ data: { ownerUserId, originOrgId, content: 'memoria 0552' } });
}

async function createFailedRequest(svc, ownerId, memId, orgId = null) {
  const trigger = `trg_552_${memId.replace(/[^a-zA-Z0-9]/g, '')}`;
  try {
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER "${trigger}" BEFORE DELETE ON "UserMemory" WHEN old.id = '${safeId(memId)}' BEGIN SELECT RAISE(ABORT, 'fault 0552'); END;`,
    );
    const created = await svc.requestDeletion(ownerId, orgId, 'user_memory', memId);
    return { created, trigger };
  } catch (e) {
    await dropTrigger(trigger);
    throw e;
  }
}

async function snapshot(id) {
  return prisma.deletionRequest.findUnique({ where: { id } });
}

function isStatus(err, status) {
  return err?.getStatus?.() === status;
}

before(async () => {
  for (const k of Object.keys(process.env)) {
    if (k.startsWith('DELETION_')) ORIGINAL_ENV[k] = process.env[k];
  }
  TMP_DIR = mkdtempSync(path.join(tmpdir(), 'tributai-0552-'));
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
  for (const k of Object.keys(process.env)) {
    if (k.startsWith('DELETION_')) delete process.env[k];
  }
  Object.assign(process.env, ORIGINAL_ENV);
  if (ORIGINAL_NODE_ENV === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = ORIGINAL_NODE_ENV;
});

// ===================== A. FALHA TÉCNICA NO CLAIM =====================

test('05.5.2 A/F: falha técnica no updateMany do claim marca failed condicionalmente e retry conclui', async () => {
  const normalSvc = makeService();
  const owner = await createUser();
  const mem = await createPersonalMemory(owner.id);

  const flakyPrisma = makeFlakyPrisma(prisma, {
    deletionRequest: {
      updateMany: failOnce((args) => args?.data?.status === 'processing' && 'processingToken' in (args?.data || {})),
    },
  });
  const flakySvc = makeService(flakyPrisma);
  const created = await flakySvc.requestDeletion(owner.id, null, 'user_memory', mem.id);

  assert.equal(created.status, 'failed');
  assert.equal(created.attempts, 0, 'claim falhou antes do incremento de attempts');
  assert.ok(String(created.lastError || '').includes('injected'));
  assert.equal(created.processingToken, null);
  assert.equal(created.processingStartedAt, null);
  const failedAudit = await prisma.auditEvent.findMany({ where: { action: 'deletion.failed', resourceId: created.id } });
  assert.equal(failedAudit.length, 1);
  assert.equal(JSON.parse(failedAudit[0].metadata).stage, 'pre_claim');
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 0);
  assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }), 'recurso intacto');

  const done = await normalSvc.processRequest(owner.id, created.id);
  assert.equal(done.status, 'completed');
  assert.equal(done.attempts, 1);
  assert.equal(done.lastError, null);
  assert.equal(done.processingToken, null);
  assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
});

// ===================== B. FALHA TÉCNICA NO findUnique INICIAL =====================

test('05.5.2 B/F: falha técnica no findUnique inicial em processRequest persiste failed e retry conclui', async () => {
  const normalSvc = makeService();
  const owner = await createUser();
  const mem = await createPersonalMemory(owner.id);
  const { created, trigger } = await createFailedRequest(normalSvc, owner.id, mem.id);
  await dropTrigger(trigger);
  assert.equal(created.status, 'failed');
  assert.equal(created.attempts, 1);

  const flakyPrisma = makeFlakyPrisma(prisma, {
    deletionRequest: { findUnique: failOnce() },
  });
  const flakySvc = makeService(flakyPrisma);
  await assert.rejects(
    () => flakySvc.processRequest(owner.id, created.id),
    (err) => String(err?.message || '').includes('injected'),
  );

  const failed = await snapshot(created.id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.attempts, 1, 'attempts não muda sem claim');
  assert.ok(String(failed.lastError || '').includes('injected'));
  assert.equal(failed.processingToken, null);
  assert.equal(failed.processingStartedAt, null, 'falha pré-claim não mantém lease de processamento');
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 0);
  assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));
  assert.equal(
    await prisma.auditEvent.count({ where: { action: 'deletion.failed', resourceId: created.id } }),
    1,
    'uma falha técnica auditada',
  );

  const done = await normalSvc.processRequest(owner.id, created.id);
  assert.equal(done.status, 'completed');
  assert.equal(done.attempts, 2);
  assert.equal(done.lastError, null);
  assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
});

test('05.5.2 B2/F: falha técnica no findUnique do processAttempt em requestDeletion deixa failed coerente e retry conclui', async () => {
  const normalSvc = makeService();
  const owner = await createUser();
  const mem = await createPersonalMemory(owner.id);
  const flakyPrisma = makeFlakyPrisma(prisma, {
    deletionRequest: { findUnique: failOnce() },
  });
  const flakySvc = makeService(flakyPrisma);
  const created = await flakySvc.requestDeletion(owner.id, null, 'user_memory', mem.id);

  assert.equal(created.status, 'failed');
  assert.equal(created.attempts, 0);
  assert.ok(String(created.lastError || '').includes('injected'));
  assert.equal(created.processingToken, null);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 0);
  assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));
  assert.equal(
    await prisma.auditEvent.count({ where: { action: 'deletion.failed', resourceId: created.id } }),
    1,
  );

  const done = await normalSvc.processRequest(owner.id, created.id);
  assert.equal(done.status, 'completed');
  assert.equal(done.attempts, 1);
  assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
});

// ===================== C. FALHA TÉCNICA NA AUTORIZAÇÃO PRELIMINAR =====================

test('05.5.2 C/F: falha técnica ao consultar membership na autorização preliminar persiste failed; Forbidden não vira falha técnica', async () => {
  const normalSvc = makeService();
  const admin = await createUser();
  const outsider = await createUser();
  const org = await createOrg('OrgC552');
  await prisma.membership.create({ data: { userId: admin.id, orgId: org.id, role: 'ADMIN', active: true } });
  const orgMem = await prisma.organizationMemory.create({
    data: { orgId: org.id, createdByUserId: admin.id, content: 'org mem 552' },
  });

  // 1ª consulta: autorização inicial (authorizeSubject). 2ª: autorização preliminar do processAttempt.
  let calls = 0;
  const flakyPrisma = makeFlakyPrisma(prisma, {
    membership: {
      findUnique: (...args) => {
        calls++;
        if (calls === 2) return 'throw';
        return undefined;
      },
    },
  });
  const flakySvc = makeService(flakyPrisma);
  const created = await flakySvc.requestDeletion(admin.id, org.id, 'org_memory', orgMem.id);

  assert.equal(created.status, 'failed');
  assert.equal(created.attempts, 0);
  assert.ok(String(created.lastError || '').includes('injected'));
  assert.equal(created.processingToken, null);
  assert.ok(await prisma.organizationMemory.findUnique({ where: { id: orgMem.id } }), 'recurso intacto');
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 0);
  assert.equal(
    await prisma.auditEvent.count({ where: { action: 'deletion.failed', resourceId: created.id } }),
    1,
  );

  // ForbiddenException não é registrada como falha técnica.
  const failedAuditsBefore = await prisma.auditEvent.count({
    where: { action: 'deletion.failed', resourceId: created.id },
  });
  await assert.rejects(() => normalSvc.processRequest(outsider.id, created.id), (err) => isStatus(err, 403));
  const afterForbidden = await snapshot(created.id);
  assert.equal(
    await prisma.auditEvent.count({ where: { action: 'deletion.failed', resourceId: created.id } }),
    failedAuditsBefore,
    '403 não gera falha técnica',
  );
  assert.equal(afterForbidden.attempts, created.attempts);
  assert.equal(afterForbidden.status, created.status);

  const done = await normalSvc.processRequest(admin.id, created.id);
  assert.equal(done.status, 'completed');
  assert.equal(done.attempts, 1);
  assert.equal(await prisma.organizationMemory.count({ where: { id: orgMem.id } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
});

// ===================== D. CONCORRÊNCIA COM FALHA DE UMA EXECUÇÃO =====================

test('05.5.2 D: duas execuções concorrentes com falha técnica em uma delas mantêm um único expurgo/tombstone', async () => {
  const normalSvc = makeService();
  const owner = await createUser();
  const mem = await createPersonalMemory(owner.id);
  const { created, trigger } = await createFailedRequest(normalSvc, owner.id, mem.id);
  await dropTrigger(trigger);

  const flakyPrisma = makeFlakyPrisma(prisma, {
    deletionRequest: {
      updateMany: failOnce((args) => args?.data?.status === 'processing' && 'processingToken' in (args?.data || {})),
    },
  });
  const flakySvc = makeService(flakyPrisma);

  const results = await Promise.allSettled([
    normalSvc.processRequest(owner.id, created.id),
    flakySvc.processRequest(owner.id, created.id),
  ]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1, 'somente uma execução efetiva');
  assert.equal(rejected.length, 1);
  assert.ok(String(rejected[0].reason?.message || '').includes('injected'));
  assert.equal(fulfilled[0].value.status, 'completed');

  const finalReq = await snapshot(created.id);
  assert.equal(finalReq.status, 'completed');
  assert.equal(finalReq.attempts, 2, 'falha sem claim não incrementa attempts');
  assert.equal(finalReq.lastError, null);
  assert.equal(finalReq.processingToken, null);
  assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
  assert.equal(
    await prisma.auditEvent.count({ where: { action: 'deletion.complete', resourceId: mem.id } }),
    1,
  );
});

// ===================== E/G. CONFLITO E PROTEÇÃO DO TOKEN DE OUTRA EXECUÇÃO =====================

test('05.5.2 E: conflito de claim não altera estado de outra execução nem audita falha técnica', async () => {
  const svc = makeService();
  const owner = await createUser();
  const mem = await createPersonalMemory(owner.id);
  const { created, trigger } = await createFailedRequest(svc, owner.id, mem.id);
  await dropTrigger(trigger);

  const startedAt = new Date();
  await prisma.deletionRequest.update({
    where: { id: created.id },
    data: { status: 'processing', processingToken: 'other-token', processingStartedAt: startedAt, attempts: 7, lastError: null },
  });
  const failedAuditsBefore = await prisma.auditEvent.count({
    where: { action: 'deletion.failed', resourceId: created.id },
  });

  await assert.rejects(() => svc.processRequest(owner.id, created.id), (err) => isStatus(err, 409));

  const locked = await snapshot(created.id);
  assert.equal(locked.status, 'processing');
  assert.equal(locked.attempts, 7);
  assert.equal(locked.lastError, null);
  assert.equal(locked.processingToken, 'other-token');
  assert.equal(locked.processingStartedAt.getTime(), startedAt.getTime());
  assert.equal(
    await prisma.auditEvent.count({ where: { action: 'deletion.failed', resourceId: created.id } }),
    failedAuditsBefore,
    'ConflictException não gera falha técnica',
  );
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 0);
  assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));

  // Lease abandonado (5 min) continua recuperável.
  await prisma.deletionRequest.update({
    where: { id: created.id },
    data: { processingStartedAt: new Date(Date.now() - 10 * 60 * 1000) },
  });
  const done = await svc.processRequest(owner.id, created.id);
  assert.equal(done.status, 'completed');
  assert.equal(done.attempts, 8);
  assert.equal(done.processingToken, null);
  assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
});

test('05.5.2 G: falha técnica no claim não sobrescreve processingToken de execução ativa', async () => {
  const normalSvc = makeService();
  const owner = await createUser();
  const mem = await createPersonalMemory(owner.id);
  const { created, trigger } = await createFailedRequest(normalSvc, owner.id, mem.id);
  await dropTrigger(trigger);

  const startedAt = new Date();
  await prisma.deletionRequest.update({
    where: { id: created.id },
    data: { status: 'processing', processingToken: 'active-token', processingStartedAt: startedAt, attempts: 4, lastError: 'preservar' },
  });

  const flakyPrisma = makeFlakyPrisma(prisma, {
    deletionRequest: {
      updateMany: failOnce((args) => args?.data?.status === 'processing' && 'processingToken' in (args?.data || {})),
    },
  });
  const flakySvc = makeService(flakyPrisma);
  await assert.rejects(
    () => flakySvc.processRequest(owner.id, created.id),
    (err) => String(err?.message || '').includes('injected'),
  );

  const current = await snapshot(created.id);
  assert.equal(current.status, 'processing');
  assert.equal(current.attempts, 4);
  assert.equal(current.lastError, 'preservar');
  assert.equal(current.processingToken, 'active-token');
  assert.equal(current.processingStartedAt.getTime(), startedAt.getTime());
  assert.equal(
    await prisma.auditEvent.count({ where: { action: 'deletion.failed', resourceId: created.id } }),
    0,
    'execução ativa não é sobrescrita nem auditada como falha pré-claim',
  );
  assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));

  // Execução ativa continua podendo concluir.
  const normalAgain = makeService();
  await prisma.deletionRequest.update({
    where: { id: created.id },
    data: { processingStartedAt: new Date(Date.now() - 10 * 60 * 1000) },
  });
  const done = await normalAgain.processRequest(owner.id, created.id);
  assert.equal(done.status, 'completed');
  assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
});

// ===================== G2. BANCO INDISPONÍVEL IMPEDE PERSISTIR A FALHA =====================

test('05.5.2 G2: banco indisponível impede persistir a falha; estado fica consistente e retry recupera', async () => {
  const normalSvc = makeService();
  const owner = await createUser();
  const mem = await createPersonalMemory(owner.id);
  const { created, trigger } = await createFailedRequest(normalSvc, owner.id, mem.id);
  await dropTrigger(trigger);
  const before = await snapshot(created.id);

  const flakyPrisma = makeFlakyPrisma(prisma, {
    deletionRequest: {
      findUnique: () => 'throw',
      updateMany: () => 'throw',
    },
  });
  const flakySvc = makeService(flakyPrisma);
  await assert.rejects(
    () => flakySvc.processRequest(owner.id, created.id),
    (err) => String(err?.message || '').includes('injected'),
  );

  // Nada foi persistido porque o banco estava indisponível; estado anterior permanece íntegro.
  const after = await snapshot(created.id);
  assert.equal(after.status, before.status);
  assert.equal(after.attempts, before.attempts);
  assert.equal(after.lastError, before.lastError);
  assert.equal(after.processingToken, before.processingToken);
  assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));

  // Retry com banco restaurado conclui normalmente.
  const done = await normalSvc.processRequest(owner.id, created.id);
  assert.equal(done.status, 'completed');
  assert.equal(done.attempts, 2);
  assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
});
