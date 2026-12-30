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
const HMAC_KEY = 'a'.repeat(40);
const ENC_KEY = 'b'.repeat(40);
const ENV = {
  DELETION_HMAC_KEY: HMAC_KEY,
  DELETION_ENCRYPTION_KEY: ENC_KEY,
  DELETION_ACTIVE_KEY_VERSION: 'hmac-sha256-v1',
  DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: 'aes-256-gcm-v1',
};

let TMP_DIR = '';
let DB_PATH = '';
let prisma = null;
let phoneCounter = 0;
const ORIGINAL_ENV = {};
const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

function makeService() {
  for (const k of Object.keys(process.env)) {
    if (k.startsWith('DELETION_')) delete process.env[k];
  }
  process.env.NODE_ENV = 'test';
  Object.assign(process.env, ENV);
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  return new DeletionService(prisma, orgs, audit);
}

function safeId(id) {
  return String(id).replace(/'/g, "''");
}

async function dropTrigger(name) {
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${name}"`);
}

async function failDeleteOn(table, column, id, triggerName) {
  await prisma.$executeRawUnsafe(
    `CREATE TRIGGER "${triggerName}" BEFORE DELETE ON "${table}" WHEN old.${column} = '${safeId(id)}' BEGIN SELECT RAISE(ABORT, 'fault injected 0551'); END;`,
  );
}

before(async () => {
  for (const k of Object.keys(process.env)) {
    if (k.startsWith('DELETION_')) ORIGINAL_ENV[k] = process.env[k];
  }
  TMP_DIR = mkdtempSync(path.join(tmpdir(), 'tributai-0551-'));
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

async function createUser(role = 'USER') {
  phoneCounter++;
  return prisma.user.create({
    data: { phone: `u0551-${Date.now()}-${phoneCounter}`, passwordHash: 'x', role, active: true },
  });
}

async function createOrg(name) {
  phoneCounter++;
  return prisma.organization.create({ data: { name, slug: `org-0551-${Date.now()}-${phoneCounter}` } });
}

async function createMembership(userId, orgId, role) {
  return prisma.membership.create({ data: { userId, orgId, role, active: true } });
}

async function createPersonalMemory(ownerUserId, originOrgId = null) {
  return prisma.userMemory.create({ data: { ownerUserId, originOrgId, content: 'memoria pessoal 0551' } });
}

async function createOrgMemory(orgId, createdByUserId) {
  return prisma.organizationMemory.create({ data: { orgId, createdByUserId, content: 'memoria organizacional 0551' } });
}

async function createOrgDocument(orgId) {
  const doc = await prisma.document.create({
    data: { title: 'doc 0551', content: 'conteudo', status: 'ready', orgId },
  });
  await prisma.chunk.create({ data: { documentId: doc.id, content: 'conteudo', position: 0 } });
  return doc;
}

async function snapshotRequest(id) {
  return prisma.deletionRequest.findUnique({ where: { id } });
}

function isStatus(err, status) {
  return err?.getStatus?.() === status;
}

// ===================== A. ATOR NÃO AUTORIZADO =====================

test('05.5.1 A: ator não autorizado com subjectRef inválido não altera status, attempts, processingToken nem audita', async () => {
  const svc = makeService();
  const owner = await createUser();
  const outsider = await createUser();
  const orgAdmin = await createUser();
  const org = await createOrg('OrgA');
  await createMembership(orgAdmin.id, org.id, 'ADMIN');
  const mem = await createPersonalMemory(owner.id, org.id);

  const trigger = `trg_551_a_${mem.id.replace(/[^a-zA-Z0-9]/g, '')}`;
  try {
    await failDeleteOn('UserMemory', 'id', mem.id, trigger);
    const created = await svc.requestDeletion(owner.id, org.id, 'user_memory', mem.id);
    assert.equal(created.status, 'failed');
    assert.equal(created.attempts, 1);
    await dropTrigger(trigger);

    await prisma.deletionRequest.update({
      where: { id: created.id },
      data: { subjectRef: Buffer.from('referencia invalida adulterada').toString('base64') },
    });
    const before = await snapshotRequest(created.id);

    for (const actor of [outsider, orgAdmin]) {
      await assert.rejects(
        () => svc.processRequest(actor.id, created.id),
        (err) => {
          assert.equal(err.getStatus?.(), 403);
          return true;
        },
      );
    }
    const afterAttacks = await snapshotRequest(created.id);
    assert.equal(afterAttacks.status, before.status);
    assert.equal(afterAttacks.attempts, before.attempts);
    assert.equal(afterAttacks.processingToken, before.processingToken);
    assert.equal(afterAttacks.lastError, before.lastError);
    assert.equal(
      await prisma.auditEvent.count({ where: { action: 'deletion.validation_failed', resourceId: created.id } }),
      0,
      'ator não autorizado não gera auditoria de falha',
    );
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }), 'recurso intacto');

    // Proprietário legítimo recebe erro controlado e sanitizado.
    await assert.rejects(
      () => svc.processRequest(owner.id, created.id),
      (err) => {
        assert.equal(err.getStatus?.(), 403);
        assert.equal(err.message, 'Não foi possível validar a solicitação de exclusão.');
        return true;
      },
    );
    const ownerUpdated = await snapshotRequest(created.id);
    assert.equal(ownerUpdated.status, 'failed');
    assert.equal(ownerUpdated.lastError, 'falha ao decifrar referencia');
    assert.equal(
      await prisma.auditEvent.count({ where: { action: 'deletion.validation_failed', resourceId: created.id } }),
      1,
    );
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 0);
  } finally {
    await dropTrigger(trigger);
  }
});

test('05.5.1 A2: ator não autorizado com versão de chave ausente não altera estado; fail-closed para todos', async () => {
  const svc = makeService();
  const owner = await createUser();
  const outsider = await createUser();
  const orgAdmin = await createUser();
  const superAdmin = await createUser('SUPER_ADMIN');
  const org = await createOrg('OrgA2');
  await createMembership(orgAdmin.id, org.id, 'ADMIN');
  const mem = await createPersonalMemory(owner.id, org.id);

  const trigger = `trg_551_a2_${mem.id.replace(/[^a-zA-Z0-9]/g, '')}`;
  try {
    await failDeleteOn('UserMemory', 'id', mem.id, trigger);
    const created = await svc.requestDeletion(owner.id, org.id, 'user_memory', mem.id);
    await dropTrigger(trigger);

    await prisma.deletionRequest.update({
      where: { id: created.id },
      data: { subjectRefKeyVersion: 'aes-256-gcm-v99' },
    });
    const before = await snapshotRequest(created.id);

    for (const actor of [outsider, orgAdmin]) {
      await assert.rejects(() => svc.processRequest(actor.id, created.id), (err) => isStatus(err, 403));
    }
    const afterAttacks = await snapshotRequest(created.id);
    assert.equal(afterAttacks.status, before.status);
    assert.equal(afterAttacks.attempts, before.attempts);
    assert.equal(afterAttacks.processingToken, before.processingToken);
    assert.equal(afterAttacks.lastError, before.lastError);
    assert.equal(
      await prisma.auditEvent.count({ where: { action: 'deletion.validation_failed', resourceId: created.id } }),
      0,
    );
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));

    // Proprietário e SUPER_ADMIN: erro controlado, sem completar nem expor chaves.
    for (const actor of [owner, superAdmin]) {
      await assert.rejects(
        () => svc.processRequest(actor.id, created.id),
        (err) => {
          assert.equal(err.getStatus?.(), 403);
          assert.equal(err.message, 'Não foi possível validar a solicitação de exclusão.');
          return true;
        },
      );
    }
    const updated = await snapshotRequest(created.id);
    assert.equal(updated.status, 'failed');
    assert.equal(updated.lastError, 'chave de criptografia indisponivel');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));
  } finally {
    await dropTrigger(trigger);
  }
});

// ===================== B. MEMBERSHIP REVOGADA ENTRE AUTORIZAÇÃO E EXPURGO =====================

test('05.5.1 B: membership revogada após autorização inicial é detectada na transação; recurso intacto, sem tombstone', async () => {
  const svc = makeService();
  const admin = await createUser();
  const org = await createOrg('OrgB');
  await createMembership(admin.id, org.id, 'ADMIN');
  const mem = await createOrgMemory(org.id, admin.id);
  const trigger = `trg_551_b_${mem.id.replace(/[^a-zA-Z0-9]/g, '')}`;
  try {
    // Barreira controlada: ao adquirir o claim (status -> processing), revoga o membership.
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER "${trigger}" AFTER UPDATE ON "DeletionRequest" ` +
        `WHEN NEW.status = 'processing' AND OLD.status <> 'processing' ` +
        `BEGIN UPDATE "Membership" SET active = 0 WHERE userId = '${safeId(admin.id)}' AND orgId = '${safeId(org.id)}'; END;`,
    );
    await assert.rejects(
      () => svc.requestDeletion(admin.id, org.id, 'org_memory', mem.id),
      (err) => isStatus(err, 403),
    );
    const req = await prisma.deletionRequest.findFirst({
      where: { requesterUserId: admin.id, subjectType: 'org_memory' },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(req);
    assert.equal(req.status, 'pending', 'claim revertido após falha de autorização');
    assert.equal(req.attempts, 0, 'attempts restaurado');
    assert.equal(req.processingToken, null);
    assert.equal(req.lastError, null);
    assert.ok(await prisma.organizationMemory.findUnique({ where: { id: mem.id } }), 'recurso intacto');
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: req.id } }), 0);

    await dropTrigger(trigger);
    await prisma.membership.update({
      where: { userId_orgId: { userId: admin.id, orgId: org.id } },
      data: { active: true },
    });
    const done = await svc.processRequest(admin.id, req.id);
    assert.equal(done.status, 'completed');
    assert.equal(await prisma.organizationMemory.count({ where: { id: mem.id } }), 0);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: req.id } }), 1);
  } finally {
    await dropTrigger(trigger);
  }
});

// ===================== C/D/E. OWNERSHIP E ESCOPO =====================

test('05.5.1 C/D: proprietário USER reprocessa memória pessoal vinculada à org; ADMIN da org não exclui memória de terceiro', async () => {
  const svc = makeService();
  const owner = await createUser();
  const orgAdmin = await createUser();
  const org = await createOrg('OrgC');
  await createMembership(orgAdmin.id, org.id, 'ADMIN');
  const mem = await createPersonalMemory(owner.id, org.id);

  // ADMIN da organização não exclui memória pessoal de terceiro.
  await assert.rejects(
    () => svc.requestDeletion(orgAdmin.id, org.id, 'user_memory', mem.id),
    (err) => isStatus(err, 403),
  );
  assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));

  const trigger = `trg_551_c_${mem.id.replace(/[^a-zA-Z0-9]/g, '')}`;
  try {
    await failDeleteOn('UserMemory', 'id', mem.id, trigger);
    const created = await svc.requestDeletion(owner.id, org.id, 'user_memory', mem.id);
    assert.equal(created.status, 'failed');
    assert.equal(created.attempts, 1);
    await dropTrigger(trigger);

    // ADMIN da org não reprocessa solicitação de memória pessoal de terceiro.
    const before = await snapshotRequest(created.id);
    await assert.rejects(() => svc.processRequest(orgAdmin.id, created.id), (err) => isStatus(err, 403));
    const after = await snapshotRequest(created.id);
    assert.equal(after.status, before.status);
    assert.equal(after.attempts, before.attempts);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));

    const done = await svc.processRequest(owner.id, created.id);
    assert.equal(done.status, 'completed');
    assert.equal(done.attempts, 2);
    assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
  } finally {
    await dropTrigger(trigger);
  }
});

test('05.5.1 E: ADMIN ativo exclui org_memory e document; membership revogada e orgId divergente impedem', async () => {
  const svc = makeService();
  const admin = await createUser();
  const org1 = await createOrg('OrgE1');
  const org2 = await createOrg('OrgE2');
  await createMembership(admin.id, org1.id, 'ADMIN');

  // orgId divergente impede.
  const mem = await createOrgMemory(org1.id, admin.id);
  await assert.rejects(
    () => svc.requestDeletion(admin.id, org2.id, 'org_memory', mem.id),
    (err) => isStatus(err, 403),
  );
  assert.ok(await prisma.organizationMemory.findUnique({ where: { id: mem.id } }));

  // membership revogada impede.
  await prisma.membership.update({
    where: { userId_orgId: { userId: admin.id, orgId: org1.id } },
    data: { active: false },
  });
  await assert.rejects(
    () => svc.requestDeletion(admin.id, org1.id, 'org_memory', mem.id),
    (err) => isStatus(err, 403),
  );
  assert.ok(await prisma.organizationMemory.findUnique({ where: { id: mem.id } }));

  // ADMIN ativo conclui exclusão autorizada.
  await prisma.membership.update({
    where: { userId_orgId: { userId: admin.id, orgId: org1.id } },
    data: { active: true },
  });
  const done = await svc.requestDeletion(admin.id, org1.id, 'org_memory', mem.id);
  assert.equal(done.status, 'completed');
  assert.equal(await prisma.organizationMemory.count({ where: { id: mem.id } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: done.id } }), 1);

  // document organizacional: escopo divergente e documento global negados ao ADMIN.
  const doc = await createOrgDocument(org1.id);
  await assert.rejects(
    () => svc.requestDeletion(admin.id, org2.id, 'document', doc.id),
    (err) => isStatus(err, 403),
  );
  assert.ok(await prisma.document.findUnique({ where: { id: doc.id } }));
  const globalDoc = await createOrgDocument(null);
  await assert.rejects(
    () => svc.requestDeletion(admin.id, org1.id, 'document', globalDoc.id),
    (err) => isStatus(err, 403),
  );
  assert.ok(await prisma.document.findUnique({ where: { id: globalDoc.id } }));
  const docDone = await svc.requestDeletion(admin.id, org1.id, 'document', doc.id);
  assert.equal(docDone.status, 'completed');
  assert.equal(await prisma.document.count({ where: { id: doc.id } }), 0);
  assert.equal(await prisma.chunk.count({ where: { documentId: doc.id } }), 0);
  assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: docDone.id } }), 1);
});

// ===================== F. CONCORRÊNCIA =====================

test('05.5.1 F: duas execuções simultâneas resultam em um único expurgo/tombstone e sem conclusão falsa', async () => {
  const svc = makeService();
  const owner = await createUser();
  const mem = await createPersonalMemory(owner.id);
  const trigger = `trg_551_f_${mem.id.replace(/[^a-zA-Z0-9]/g, '')}`;
  try {
    await failDeleteOn('UserMemory', 'id', mem.id, trigger);
    const created = await svc.requestDeletion(owner.id, null, 'user_memory', mem.id);
    assert.equal(created.status, 'failed');
    await dropTrigger(trigger);

    const results = await Promise.allSettled([
      svc.processRequest(owner.id, created.id),
      svc.processRequest(owner.id, created.id),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    assert.ok(fulfilled.length >= 1, 'ao menos uma execução conclui');
    for (const r of rejected) {
      assert.equal(r.reason.getStatus?.(), 409, 'concorrente recebe conflito controlado');
    }
    for (const r of fulfilled) {
      assert.equal(r.value.status, 'completed');
    }
    const finalReq = await snapshotRequest(created.id);
    assert.equal(finalReq.status, 'completed');
    assert.equal(finalReq.processingToken, null);
    assert.equal(finalReq.attempts, 2);
    assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
    assert.equal(
      await prisma.auditEvent.count({ where: { action: 'deletion.complete', resourceId: mem.id } }),
      1,
      'somente uma execução efetiva',
    );
  } finally {
    await dropTrigger(trigger);
  }
});

// ===================== G. FALHAS =====================

test('05.5.1 G1: falha antes do claim (referência inválida) mantém estado coerente e retry após corrigir funciona', async () => {
  const svc = makeService();
  const owner = await createUser();
  const mem = await createPersonalMemory(owner.id);
  const trigger = `trg_551_g1_${mem.id.replace(/[^a-zA-Z0-9]/g, '')}`;
  try {
    await failDeleteOn('UserMemory', 'id', mem.id, trigger);
    const created = await svc.requestDeletion(owner.id, null, 'user_memory', mem.id);
    await dropTrigger(trigger);
    const stored = await snapshotRequest(created.id);
    const originalRef = stored.subjectRef;

    await prisma.deletionRequest.update({
      where: { id: created.id },
      data: { subjectRef: Buffer.from('ref adulterada 551').toString('base64') },
    });
    await assert.rejects(() => svc.processRequest(owner.id, created.id), (err) => isStatus(err, 403));
    const failed = await snapshotRequest(created.id);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.lastError, 'falha ao decifrar referencia');
    assert.equal(failed.processingToken, null);
    assert.equal(failed.attempts, 2);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }));

    await prisma.deletionRequest.update({ where: { id: created.id }, data: { subjectRef: originalRef } });
    const done = await svc.processRequest(owner.id, created.id);
    assert.equal(done.status, 'completed');
    assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
  } finally {
    await dropTrigger(trigger);
  }
});

test('05.5.1 G2: falha durante purge faz rollback, marca failed sem tombstone e permite retry', async () => {
  const svc = makeService();
  const owner = await createUser();
  const mem = await createPersonalMemory(owner.id);
  await prisma.memoryEmbedding.create({
    data: { memoryId: mem.id, userId: owner.id, model: 'test', dimensions: 2, vector: '[1,2]' },
  });
  const trigger = `trg_551_g2_${mem.id.replace(/[^a-zA-Z0-9]/g, '')}`;
  try {
    await failDeleteOn('MemoryEmbedding', 'memoryId', mem.id, trigger);
    const created = await svc.requestDeletion(owner.id, null, 'user_memory', mem.id);
    assert.equal(created.status, 'failed');
    assert.equal(created.attempts, 1);
    assert.ok(created.lastError);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }), 'rollback mantém memória');
    assert.equal(await prisma.memoryEmbedding.count({ where: { memoryId: mem.id } }), 1, 'rollback mantém embedding');

    await dropTrigger(trigger);
    const done = await svc.processRequest(owner.id, created.id);
    assert.equal(done.status, 'completed');
    assert.equal(done.attempts, 2);
    assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
    assert.equal(await prisma.memoryEmbedding.count({ where: { memoryId: mem.id } }), 0);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
  } finally {
    await dropTrigger(trigger);
  }
});

test('05.5.1 G3: falha de auditoria de conclusão desfaz expurgo, marca failed e permite retry', async () => {
  const svc = makeService();
  const owner = await createUser();
  const mem = await createPersonalMemory(owner.id);
  const trigger = `trg_551_g3_${mem.id.replace(/[^a-zA-Z0-9]/g, '')}`;
  try {
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER "${trigger}" BEFORE INSERT ON "AuditEvent" WHEN NEW.action = 'deletion.complete' ` +
        `BEGIN SELECT RAISE(ABORT, 'audit fault injected'); END;`,
    );
    const created = await svc.requestDeletion(owner.id, null, 'user_memory', mem.id);
    assert.equal(created.status, 'failed');
    assert.equal(created.attempts, 1);
    assert.ok(created.lastError);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }), 'rollback mantém memória');
    assert.equal(
      await prisma.auditEvent.count({ where: { action: 'deletion.complete', resourceId: mem.id } }),
      0,
    );
    assert.equal(
      await prisma.auditEvent.count({ where: { action: 'deletion.failed', resourceId: mem.id } }),
      1,
      'falha de processamento auditada',
    );

    await dropTrigger(trigger);
    const done = await svc.processRequest(owner.id, created.id);
    assert.equal(done.status, 'completed');
    assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
  } finally {
    await dropTrigger(trigger);
  }
});

test('05.5.1 G4: falha também na auditoria de falha mantém solicitação failed coerente e permite retry', async () => {
  const svc = makeService();
  const owner = await createUser();
  const mem = await createPersonalMemory(owner.id);
  const trigger = `trg_551_g4_${mem.id.replace(/[^a-zA-Z0-9]/g, '')}`;
  try {
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER "${trigger}" BEFORE INSERT ON "AuditEvent" ` +
        `WHEN NEW.action IN ('deletion.complete', 'deletion.failed') ` +
        `BEGIN SELECT RAISE(ABORT, 'audit fault injected all'); END;`,
    );
    const created = await svc.requestDeletion(owner.id, null, 'user_memory', mem.id);
    assert.equal(created.status, 'failed');
    assert.equal(created.attempts, 1);
    assert.ok(created.lastError, 'lastError sanitizado persistido');
    assert.equal(created.processingToken, null);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 0);
    assert.ok(await prisma.userMemory.findUnique({ where: { id: mem.id } }), 'recurso intacto');

    await dropTrigger(trigger);
    const done = await svc.processRequest(owner.id, created.id);
    assert.equal(done.status, 'completed');
    assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
    assert.equal(await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } }), 1);
  } finally {
    await dropTrigger(trigger);
  }
});
