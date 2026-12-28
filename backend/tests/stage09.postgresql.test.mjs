import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  assertSafeTestDatabase,
  assertSameServer,
  quotePgIdent,
} from '../scripts/pg-test-utils.mjs';

const RUN = process.env.TRIBUTAI_PG_TEST === '1';
const BACKEND = path.resolve('.');
const PG_URL = process.env.DATABASE_URL || '';
let prisma = null;
let target = null;
let admin = null;

if (RUN) {
  target = assertSafeTestDatabase(PG_URL, { role: 'target' });
  if (process.env.PG_TEST_ADMIN_URL) {
    admin = assertSafeTestDatabase(process.env.PG_TEST_ADMIN_URL, { role: 'admin' });
    assertSameServer(target, admin);
  }
}

function runPrisma(args, extraEnv = {}) {
  return execFileSync(process.execPath, ['node_modules/prisma/build/index.js', ...args], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: PG_URL, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  });
}

if (RUN) {
  before(async () => {
    runPrisma(['generate', '--schema', 'prisma/postgresql/schema.prisma']);
    const { PrismaClient } = await import('../generated/postgresql/index.js');
    if (admin) {
      const adminClient = new PrismaClient({ datasources: { db: { url: admin.raw } } });
      await adminClient.$connect();
      try {
        // Revalida a segurança imediatamente antes do DROP DATABASE.
        const safeTarget = assertSafeTestDatabase(PG_URL, { role: 'target' });
        const safeAdmin = assertSafeTestDatabase(process.env.PG_TEST_ADMIN_URL, { role: 'admin' });
        assertSameServer(safeTarget, safeAdmin);
        const dbIdent = quotePgIdent(safeTarget.database);
        await adminClient.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${dbIdent} WITH (FORCE)`);
        if (safeTarget.username) {
          await adminClient.$executeRawUnsafe(`CREATE DATABASE ${dbIdent} OWNER ${quotePgIdent(safeTarget.username)}`);
        } else {
          await adminClient.$executeRawUnsafe(`CREATE DATABASE ${dbIdent}`);
        }
      } finally {
        await adminClient.$disconnect();
      }
    }
    runPrisma(['migrate', 'deploy', '--schema', 'prisma/postgresql/schema.prisma']);
    prisma = new PrismaClient({ datasources: { db: { url: PG_URL } } });
    await prisma.$connect();
  });

  after(async () => {
    if (prisma) {
      try { await prisma.$disconnect(); } catch {}
    }
    if (admin) {
      try {
        const safeTarget = assertSafeTestDatabase(PG_URL, { role: 'target' });
        const safeAdmin = assertSafeTestDatabase(process.env.PG_TEST_ADMIN_URL, { role: 'admin' });
        assertSameServer(safeTarget, safeAdmin);
        const dbIdent = quotePgIdent(safeTarget.database);
        const { PrismaClient } = await import('../generated/postgresql/index.js');
        const adminClient = new PrismaClient({ datasources: { db: { url: safeAdmin.raw } } });
        await adminClient.$connect();
        try {
          await adminClient.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${dbIdent} WITH (FORCE)`);
        } finally {
          await adminClient.$disconnect();
        }
      } catch (e) {
        console.error(`Cleanup PostgreSQL não executado: ${e.message}`);
      }
    }
  });
}

test('PG: triggers de integridade existem', { skip: !RUN }, async () => {
  const rows = await prisma.$queryRawUnsafe(`SELECT tgname FROM pg_trigger WHERE tgname IN ('memory_version_integrity_insert','audit_event_no_update','audit_event_no_delete')`);
  const names = rows.map((r) => r.tgname);
  assert.ok(names.includes('memory_version_integrity_insert'));
  assert.ok(names.includes('audit_event_no_update'));
  assert.ok(names.includes('audit_event_no_delete'));
});

test('PG trigger: MemoryVersion.memoryId inválido é rejeitado', { skip: !RUN }, async () => {
  const user = await prisma.user.create({ data: { phone: `pg-${Date.now()}`, passwordHash: 'x', role: 'USER' } });
  const um = await prisma.userMemory.create({ data: { ownerUserId: user.id, content: 'c' } });
  let failed = false;
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "MemoryVersion" (id, "memoryId", version, content, "changeType", "actorType", "ownerUserId", "userMemoryId") VALUES ('mv-${um.id}','wrong',1,'c','create','user','${user.id}','${um.id}')`,
    );
  } catch (e) {
    failed = true;
  }
  assert.equal(failed, true);
});

test('PG trigger: AuditEvent UPDATE é bloqueado', { skip: !RUN }, async () => {
  const ev = await prisma.auditEvent.create({ data: { action: 'a', resourceType: 'R', resourceId: '1' } });
  let failed = false;
  try {
    await prisma.$executeRawUnsafe(`UPDATE "AuditEvent" SET action='b' WHERE id='${ev.id}'`);
  } catch (e) {
    failed = true;
  }
  assert.equal(failed, true);
});

test('PG constraints: violação de unicidade (phone)', { skip: !RUN }, async () => {
  const phone = `dup-${Date.now()}`;
  await prisma.user.create({ data: { phone, passwordHash: 'x', role: 'USER' } });
  let failed = false;
  try {
    await prisma.user.create({ data: { phone, passwordHash: 'x', role: 'USER' } });
  } catch (e) {
    failed = true;
    assert.ok(String(e.code || '').includes('P2002') || /unique/i.test(e.message));
  }
  assert.equal(failed, true);
});

test('PG constraints: violação de FK (Session.userId)', { skip: !RUN }, async () => {
  let failed = false;
  try {
    await prisma.session.create({ data: { tokenHash: `t-${Date.now()}`, userId: 'nonexistent-user-id', expiresAt: new Date(Date.now() + 100000) } });
  } catch (e) {
    failed = true;
  }
  assert.equal(failed, true);
});

test('PG transação: rollback em falha intermediária', { skip: !RUN }, async () => {
  const phone = `tx-${Date.now()}`;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.user.create({ data: { phone, passwordHash: 'x', role: 'USER' } });
      throw new Error('boom');
    });
  } catch {}
  const found = await prisma.user.findUnique({ where: { phone } });
  assert.equal(found, null);
});

test('PG concorrência: claim atômico com dois clientes', { skip: !RUN }, async () => {
  const { PrismaClient } = await import('../generated/postgresql/index.js');
  const p2 = new PrismaClient({ datasources: { db: { url: PG_URL } } });
  const owner = await prisma.user.create({ data: { phone: `conc-${Date.now()}`, passwordHash: 'x', role: 'USER' } });
  const reqRow = await prisma.deletionRequest.create({
    data: {
      subjectType: 'user_memory',
      subjectHash: 'h',
      subjectRef: 'r',
      subjectRefKeyVersion: 'aes-256-gcm-v1',
      subjectHashKeyVersion: 'hmac-sha256-v1',
      requesterUserId: owner.id,
      orgId: null,
      status: 'pending',
    },
  });
  const token1 = 'tok1-' + Date.now();
  const token2 = 'tok2-' + Date.now();
  const cond = {
    id: reqRow.id,
    OR: [{ status: 'pending' }, { status: 'failed' }],
  };
  const [r1, r2] = await Promise.all([
    prisma.deletionRequest.updateMany({ where: cond, data: { status: 'processing', processingToken: token1, processingStartedAt: new Date(), attempts: { increment: 1 } } }),
    p2.deletionRequest.updateMany({ where: cond, data: { status: 'processing', processingToken: token2, processingStartedAt: new Date(), attempts: { increment: 1 } } }),
  ]);
  const counts = [r1.count, r2.count];
  assert.ok(counts.filter((c) => c === 1).length === 1, `exatamente um claim deve vencer: ${counts}`);
  assert.ok(counts.filter((c) => c === 0).length === 1, `o outro deve perder: ${counts}`);
  await p2.$disconnect();
});

test('PG multi-instância: dois PrismaClient no mesmo banco', { skip: !RUN }, async () => {
  const { PrismaClient } = await import('../generated/postgresql/index.js');
  const a = new PrismaClient({ datasources: { db: { url: PG_URL } } });
  const b = new PrismaClient({ datasources: { db: { url: PG_URL } } });
  const phone = `multi-${Date.now()}`;
  const u = await a.user.create({ data: { phone, passwordHash: 'x', role: 'USER' } });
  const found = await b.user.findUnique({ where: { id: u.id } });
  assert.ok(found, 'instância B deve ver registro criado pela instância A');
  await a.$disconnect();
  await b.$disconnect();
});

test('PG isolamento: usuário A não vê memória do usuário B', { skip: !RUN }, async () => {
  const MemoryService = (await import('../dist/memory/memory.service.js')).MemoryService;
  const a = await prisma.user.create({ data: { phone: `ua-${Date.now()}`, passwordHash: 'x', role: 'USER' } });
  const b = await prisma.user.create({ data: { phone: `ub-${Date.now()}`, passwordHash: 'x', role: 'USER' } });
  await prisma.userMemory.create({ data: { ownerUserId: a.id, content: 'memoria de A' } });
  const orgs = { assertMembership: async () => {} };
  const audit = { log: async () => {} };
  const svc = new MemoryService(prisma, orgs, audit);
  const bMems = await svc.listUserMemories(b.id);
  assert.equal(bMems.length, 0);
  const aMems = await svc.listUserMemories(a.id);
  assert.equal(aMems.length, 1);
});

test('PG recuperação: lease abandonado é recuperável', { skip: !RUN }, async () => {
  const { DeletionService } = await import('../dist/deletion/deletion.service.js');
  const { OrganizationsService } = await import('../dist/organizations/organizations.service.js');
  const { AuditService } = await import('../dist/audit/audit.service.js');
  process.env.DELETION_HMAC_KEY = 'a'.repeat(40);
  process.env.DELETION_ENCRYPTION_KEY = 'b'.repeat(40);
  process.env.DELETION_ACTIVE_KEY_VERSION = 'hmac-sha256-v1';
  process.env.DELETION_ACTIVE_ENCRYPTION_KEY_VERSION = 'aes-256-gcm-v1';
  process.env.NODE_ENV = 'test';
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  const svc = new DeletionService(prisma, orgs, audit);

  const owner = await prisma.user.create({ data: { phone: `rec-${Date.now()}`, passwordHash: 'x', role: 'USER' } });
  const mem = await prisma.userMemory.create({ data: { ownerUserId: owner.id, content: 'recuperar' } });

  const trig = `trg_rec_${String(mem.id).replace(/[^a-zA-Z0-9]/g, '')}`;
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trig}" ON "UserMemory"`);
  await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION ${trig}_fn() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'fault'; END; $$ LANGUAGE plpgsql;`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${trig}" BEFORE DELETE ON "UserMemory" FOR EACH ROW WHEN (OLD.id = '${mem.id}') EXECUTE FUNCTION ${trig}_fn();`);

  const created = await svc.requestDeletion(owner.id, null, 'user_memory', mem.id);
  assert.equal(created.status, 'failed');

  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trig}" ON "UserMemory"`);
  await prisma.deletionRequest.update({ where: { id: created.id }, data: { status: 'processing', processingStartedAt: new Date(Date.now() - 10 * 60 * 1000), processingToken: 'stale' } });

  const retry = await svc.processRequest(owner.id, created.id);
  assert.equal(retry.status, 'completed');
  assert.equal(await prisma.userMemory.count({ where: { id: mem.id } }), 0);
});

test('PG migrations: status sem pendências', { skip: !RUN }, async () => {
  const out = execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'status', '--schema', 'prisma/postgresql/schema.prisma'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: PG_URL },
    encoding: 'utf8',
  });
  assert.ok(/up to date|No pending/i.test(out), out);
});

test('PG migrations: migrate deploy em banco já migrado não aplica nada', { skip: !RUN }, async () => {
  const out = execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy', '--schema', 'prisma/postgresql/schema.prisma'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: PG_URL },
    encoding: 'utf8',
  });
  assert.ok(/No pending migrations|Already in sync|up to date/i.test(out), out);
});

test('PG privacidade: histórico antigo é mascarado antes do RAG/modelo', { skip: !RUN }, async () => {
  const ChatController = (await import('../dist/chat/chat.controller.js')).ChatController;
  const PrivacyService = (await import('../dist/privacy/privacy.service.js')).PrivacyService;
  const OrganizationsService = (await import('../dist/organizations/organizations.service.js')).OrganizationsService;
  const AuditService = (await import('../dist/audit/audit.service.js')).AuditService;
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  const privacy = new PrivacyService();
  let capturedHistory = null;
  const rag = {
    search: async (msg, k, history, opts) => { capturedHistory = history; return []; },
    generate: async () => 'resposta',
  };
  const controller = new ChatController(rag, prisma, orgs, privacy);

  const user = await prisma.user.create({ data: { phone: `chat-${Date.now()}`, passwordHash: 'x', role: 'USER', active: true } });
  const conv = await prisma.conversation.create({ data: { userId: user.id, title: 'conv' } });
  await prisma.message.create({ data: { conversationId: conv.id, role: 'user', content: 'Meu CPF 123.456.789-09' } });
  await prisma.message.create({ data: { conversationId: conv.id, role: 'assistant', content: 'ok' } });

  const req = { user: { id: user.id } };
  const dto = { message: 'pergunta atual', conversationId: conv.id };
  await controller.send(dto, req);

  assert.ok(Array.isArray(capturedHistory));
  assert.equal(capturedHistory.length, 2);
  assert.ok(capturedHistory[0].content.includes('***.***.***-**'));
  assert.ok(!capturedHistory[0].content.includes('123.456.789-09'));
  assert.equal(capturedHistory[0].role, 'user');
  assert.equal(capturedHistory[1].role, 'assistant');
});

test('PG privacidade: listConversations e getConversation mascaram na leitura', { skip: !RUN }, async () => {
  const ChatController = (await import('../dist/chat/chat.controller.js')).ChatController;
  const PrivacyService = (await import('../dist/privacy/privacy.service.js')).PrivacyService;
  const OrganizationsService = (await import('../dist/organizations/organizations.service.js')).OrganizationsService;
  const AuditService = (await import('../dist/audit/audit.service.js')).AuditService;
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  const privacy = new PrivacyService();
  const rag = { search: async () => [], generate: async () => '' };
  const controller = new ChatController(rag, prisma, orgs, privacy);

  const user = await prisma.user.create({ data: { phone: `chat2-${Date.now()}`, passwordHash: 'x', role: 'USER', active: true } });
  const conv = await prisma.conversation.create({ data: { userId: user.id, title: 'conv2' } });
  await prisma.message.create({ data: { conversationId: conv.id, role: 'user', content: 'email teste@exemplo.com' } });

  const req = { user: { id: user.id } };
  const list = await controller.listConversations(req);
  const item = list.conversations.find((c) => c.id === conv.id);
  assert.ok(item.messages[0].content.includes('[email mascarado]'));
  assert.ok(!item.messages[0].content.includes('teste@exemplo.com'));

  const detail = await controller.getConversation(conv.id, req);
  assert.ok(detail.conversation.messages[0].content.includes('[email mascarado]'));
});

test('PG governança: duas aprovações concorrentes geram uma única transição', { skip: !RUN }, async () => {
  const GovernanceService = (await import('../dist/governance/governance.service.js')).GovernanceService;
  const OrganizationsService = (await import('../dist/organizations/organizations.service.js')).OrganizationsService;
  const AuditService = (await import('../dist/audit/audit.service.js')).AuditService;
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  const gov = new GovernanceService(prisma, orgs, audit);

  const author = await prisma.user.create({ data: { phone: `ga-${Date.now()}`, passwordHash: 'x', role: 'USER', active: true } });
  const admin = await prisma.user.create({ data: { phone: `gb-${Date.now()}`, passwordHash: 'x', role: 'USER', active: true } });
  const org = await prisma.organization.create({ data: { name: 'OrgGov', slug: `orggov-${Date.now()}` } });
  await prisma.membership.create({ data: { userId: author.id, orgId: org.id, role: 'USER', active: true } });
  await prisma.membership.create({ data: { userId: admin.id, orgId: org.id, role: 'ADMIN', active: true } });

  const k = await gov.createDraft(author.id, org.id, { title: 'T', content: 'C' });
  await gov.submitForReview(author.id, k.id);

  const [r1, r2] = await Promise.allSettled([
    gov.approve(admin.id, k.id),
    gov.approve(admin.id, k.id),
  ]);
  const successes = [r1, r2].filter((r) => r.status === 'fulfilled').length;
  const failures = [r1, r2].filter((r) => r.status === 'rejected').length;
  assert.equal(successes, 1);
  assert.equal(failures, 1);
  const final = await prisma.sharedKnowledge.findUnique({ where: { id: k.id } });
  assert.equal(final.status, 'approved');
});

test('PG isolamento: organização A não acessa documentos da organização B via RAG', { skip: !RUN }, async () => {
  const RagService = (await import('../dist/rag/rag.service.js')).RagService;
  const LlmService = (await import('../dist/llm/llm.service.js')).LlmService;
  const llm = new LlmService();
  const rag = new RagService(prisma, llm);
  const orgA = await prisma.organization.create({ data: { name: 'OrgA', slug: `orga-${Date.now()}` } });
  const orgB = await prisma.organization.create({ data: { name: 'OrgB', slug: `orgb-${Date.now()}` } });
  const docA = await prisma.document.create({ data: { title: 'DocA', content: 'conteudo exclusivo orgA', status: 'ready', orgId: orgA.id } });
  await prisma.chunk.create({ data: { documentId: docA.id, content: 'conteudo exclusivo orgA', position: 0 } });
  const docB = await prisma.document.create({ data: { title: 'DocB', content: 'conteudo exclusivo orgB', status: 'ready', orgId: orgB.id } });
  await prisma.chunk.create({ data: { documentId: docB.id, content: 'conteudo exclusivo orgB', position: 0 } });

  const resB = await rag.search('conteudo', 5, [], { orgIds: [orgB.id], orgId: orgB.id });
  const titlesB = resB.map((r) => r.documentTitle);
  assert.ok(titlesB.includes('DocB'));
  assert.ok(!titlesB.includes('DocA'));
});

test('PG idempotência: repetição de solicitação não duplica tombstone', { skip: !RUN }, async () => {
  const { DeletionService } = await import('../dist/deletion/deletion.service.js');
  const { OrganizationsService } = await import('../dist/organizations/organizations.service.js');
  const { AuditService } = await import('../dist/audit/audit.service.js');
  process.env.DELETION_HMAC_KEY = 'a'.repeat(40);
  process.env.DELETION_ENCRYPTION_KEY = 'b'.repeat(40);
  process.env.DELETION_ACTIVE_KEY_VERSION = 'hmac-sha256-v1';
  process.env.DELETION_ACTIVE_ENCRYPTION_KEY_VERSION = 'aes-256-gcm-v1';
  process.env.NODE_ENV = 'test';
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  const svc = new DeletionService(prisma, orgs, audit);

  const owner = await prisma.user.create({ data: { phone: `idem-${Date.now()}`, passwordHash: 'x', role: 'USER' } });
  const mem = await prisma.userMemory.create({ data: { ownerUserId: owner.id, content: 'idem' } });
  const created = await svc.requestDeletion(owner.id, null, 'user_memory', mem.id);
  assert.equal(created.status, 'completed');
  const again = await svc.processRequest(owner.id, created.id);
  assert.equal(again.status, 'completed');
  const count = await prisma.deletionTombstone.count({ where: { deletionRequestId: created.id } });
  assert.equal(count, 1);
});

test('PG multi-instância: dois clientes independentes processando mesma exclusão', { skip: !RUN }, async () => {
  const { DeletionService } = await import('../dist/deletion/deletion.service.js');
  const { OrganizationsService } = await import('../dist/organizations/organizations.service.js');
  const { AuditService } = await import('../dist/audit/audit.service.js');
  const { PrismaClient } = await import('../generated/postgresql/index.js');
  process.env.DELETION_HMAC_KEY = 'a'.repeat(40);
  process.env.DELETION_ENCRYPTION_KEY = 'b'.repeat(40);
  process.env.DELETION_ACTIVE_KEY_VERSION = 'hmac-sha256-v1';
  process.env.DELETION_ACTIVE_ENCRYPTION_KEY_VERSION = 'aes-256-gcm-v1';
  process.env.NODE_ENV = 'test';

  const pA = new PrismaClient({ datasources: { db: { url: PG_URL } } });
  const pB = new PrismaClient({ datasources: { db: { url: PG_URL } } });
  const auditA = new AuditService(pA);
  const orgsA = new OrganizationsService(pA, auditA);
  const svcA = new DeletionService(pA, orgsA, auditA);
  const auditB = new AuditService(pB);
  const orgsB = new OrganizationsService(pB, auditB);
  const svcB = new DeletionService(pB, orgsB, auditB);

  const owner = await pA.user.create({ data: { phone: `mi-${Date.now()}`, passwordHash: 'x', role: 'USER' } });
  const mem = await pA.userMemory.create({ data: { ownerUserId: owner.id, content: 'multi' } });

  const trig = `trg_mi_${String(mem.id).replace(/[^a-zA-Z0-9]/g, '')}`;
  await pA.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trig}" ON "UserMemory"`);
  await pA.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION ${trig}_fn() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'fault'; END; $$ LANGUAGE plpgsql;`);
  await pA.$executeRawUnsafe(`CREATE TRIGGER "${trig}" BEFORE DELETE ON "UserMemory" FOR EACH ROW WHEN (OLD.id = '${mem.id}') EXECUTE FUNCTION ${trig}_fn();`);

  const created = await svcA.requestDeletion(owner.id, null, 'user_memory', mem.id);
  assert.equal(created.status, 'failed');
  await pA.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trig}" ON "UserMemory"`);

  const [r1, r2] = await Promise.allSettled([
    svcA.processRequest(owner.id, created.id),
    svcB.processRequest(owner.id, created.id),
  ]);
  const statuses = [r1.status, r2.status];
  assert.ok(statuses.some((s) => s === 'fulfilled'), statuses.join(','));
  const finalReq = await pA.deletionRequest.findUnique({ where: { id: created.id } });
  assert.equal(finalReq.status, 'completed');
  const tombstones = await pA.deletionTombstone.count({ where: { deletionRequestId: created.id } });
  assert.equal(tombstones, 1);
  const memCount = await pA.userMemory.count({ where: { id: mem.id } });
  assert.equal(memCount, 0);

  await pA.$disconnect();
  await pB.$disconnect();
});

test('PG persistência: falha de gravação é sinalizada sem derrubar a resposta e sem histórico parcial', { skip: !RUN }, async () => {
  const ChatController = (await import('../dist/chat/chat.controller.js')).ChatController;
  const PrivacyService = (await import('../dist/privacy/privacy.service.js')).PrivacyService;
  const OrganizationsService = (await import('../dist/organizations/organizations.service.js')).OrganizationsService;
  const AuditService = (await import('../dist/audit/audit.service.js')).AuditService;
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  const privacy = new PrivacyService();
  const rag = { search: async () => [], generate: async () => 'resposta' };
  const user = await prisma.user.create({ data: { phone: `pf-${Date.now()}`, passwordHash: 'x', role: 'USER', active: true } });
  const conv = await prisma.conversation.create({ data: { userId: user.id, title: 'conv pf' } });
  const failingPrisma = new Proxy(prisma, {
    get(target, prop) {
      if (prop === 'message') {
        return {
          createMany: async () => { throw Object.assign(new Error('falha simulada'), { code: 'P2002' }); },
          findMany: async (args) => target.message.findMany(args),
        };
      }
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const controller = new ChatController(rag, failingPrisma, orgs, privacy);
  const res = await controller.send({ message: 'pergunta sobre conteudo tributario permitido', conversationId: conv.id }, { user: { id: user.id } });
  assert.ok(res.reply);
  assert.equal(res.persisted, false);
  const count = await prisma.message.count({ where: { conversationId: conv.id } });
  assert.equal(count, 0);
});

test('PG multi-instância (processos): dois workers independentes processando mesma exclusão', { skip: !RUN }, async () => {
  const { spawn } = await import('node:child_process');
  const { PrismaClient } = await import('../generated/postgresql/index.js');
  process.env.DELETION_HMAC_KEY = 'a'.repeat(40);
  process.env.DELETION_ENCRYPTION_KEY = 'b'.repeat(40);
  process.env.DELETION_ACTIVE_KEY_VERSION = 'hmac-sha256-v1';
  process.env.DELETION_ACTIVE_ENCRYPTION_KEY_VERSION = 'aes-256-gcm-v1';
  process.env.NODE_ENV = 'test';

  const p = new PrismaClient({ datasources: { db: { url: PG_URL } } });
  await p.$connect();

  const owner = await p.user.create({ data: { phone: `w-${Date.now()}`, passwordHash: 'x', role: 'USER' } });
  const mem = await p.userMemory.create({ data: { ownerUserId: owner.id, content: 'worker' } });

  const trig = `trg_w_${String(mem.id).replace(/[^a-zA-Z0-9]/g, '')}`;
  await p.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trig}" ON "UserMemory"`);
  await p.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION ${trig}_fn() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'fault'; END; $$ LANGUAGE plpgsql;`);
  await p.$executeRawUnsafe(`CREATE TRIGGER "${trig}" BEFORE DELETE ON "UserMemory" FOR EACH ROW WHEN (OLD.id = '${mem.id}') EXECUTE FUNCTION ${trig}_fn();`);

  // create failed request via a service instance
  const { DeletionService } = await import('../dist/deletion/deletion.service.js');
  const { OrganizationsService } = await import('../dist/organizations/organizations.service.js');
  const { AuditService } = await import('../dist/audit/audit.service.js');
  const audit = new AuditService(p);
  const orgs = new OrganizationsService(p, audit);
  const svc = new DeletionService(p, orgs, audit);
  const created = await svc.requestDeletion(owner.id, null, 'user_memory', mem.id);
  assert.equal(created.status, 'failed');
  await p.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${trig}" ON "UserMemory"`);

  function runWorker() {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, ['tests/workers/stage09.pg-worker.mjs'], {
        cwd: BACKEND,
        env: {
          ...process.env,
          DATABASE_URL: PG_URL,
          REQUEST_ID: created.id,
          ACTOR_ID: owner.id,
          DELETION_HMAC_KEY: 'a'.repeat(40),
          DELETION_ENCRYPTION_KEY: 'b'.repeat(40),
          DELETION_ACTIVE_KEY_VERSION: 'hmac-sha256-v1',
          DELETION_ACTIVE_ENCRYPTION_KEY_VERSION: 'aes-256-gcm-v1',
          NODE_ENV: 'test',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (d) => { out += d.toString(); });
      child.on('close', () => {
        try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { resolve({ ok: false, raw: out }); }
      });
    });
  }

  const [a, b] = await Promise.all([runWorker(), runWorker()]);
  assert.ok(a.ok || b.ok, JSON.stringify([a, b]));
  const finalReq = await p.deletionRequest.findUnique({ where: { id: created.id } });
  assert.equal(finalReq.status, 'completed');
  const tombstones = await p.deletionTombstone.count({ where: { deletionRequestId: created.id } });
  assert.equal(tombstones, 1);
  const memCount = await p.userMemory.count({ where: { id: mem.id } });
  assert.equal(memCount, 0);

  await p.$disconnect();
});
