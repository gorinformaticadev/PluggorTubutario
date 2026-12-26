import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '../node_modules/@prisma/client/index.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ChatController } from '../dist/chat/chat.controller.js';
import { PrivacyService } from '../dist/privacy/privacy.service.js';
import { RagService } from '../dist/rag/rag.service.js';
import { OrganizationsService } from '../dist/organizations/organizations.service.js';
import { AuditService } from '../dist/audit/audit.service.js';

const BACKEND = path.resolve('.');

let TMP_DIR = '';
let DB_PATH = '';
let prisma = null;
let userId = '';
let org1Id = '';
let org2Id = '';

function cleanup() {
  if (prisma) {
    const client = prisma;
    prisma = null;
    try {
      client.$disconnect().catch(() => {});
    } catch {}
  }
  if (TMP_DIR) {
    const dir = TMP_DIR;
    TMP_DIR = '';
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

before(async () => {
  TMP_DIR = mkdtempSync(path.join(tmpdir(), 'tributai-chatprivacy-'));
  DB_PATH = path.join(TMP_DIR, 'test.db');
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: `file:${DB_PATH}` },
    stdio: 'ignore',
  });
  prisma = new PrismaClient({ datasources: { db: { url: `file:${DB_PATH}` } } });

  const user = await prisma.user.create({
    data: { phone: '5500000000123', passwordHash: 'x', role: 'USER' },
  });
  userId = user.id;
  const org1 = await prisma.organization.create({ data: { name: 'Org1', slug: 'org1' } });
  const org2 = await prisma.organization.create({ data: { name: 'Org2', slug: 'org2' } });
  org1Id = org1.id;
  org2Id = org2.id;
  await prisma.membership.create({ data: { userId, orgId: org1Id, role: 'USER', active: true } });

  const doc1 = await prisma.document.create({
    data: { title: 'DocOrg1', content: 'conteudo tributario permitido', status: 'ready', orgId: org1Id },
  });
  await prisma.chunk.create({
    data: { documentId: doc1.id, content: 'conteudo tributario permitido', position: 0 },
  });
  const doc2 = await prisma.document.create({
    data: { title: 'DocOrg2', content: 'conteudo tributario secreto outra org', status: 'ready', orgId: org2Id },
  });
  await prisma.chunk.create({
    data: { documentId: doc2.id, content: 'conteudo tributario secreto outra org', position: 0 },
  });
});

after(async () => {
  if (prisma) {
    const client = prisma;
    prisma = null;
    try {
      await client.$disconnect();
    } catch {}
  }
  if (TMP_DIR) {
    const dir = TMP_DIR;
    TMP_DIR = '';
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});
process.on('exit', cleanup);

function makeController(options = {}) {
  const privacy = new PrivacyService();
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  const llmPayloads = [];
  const fakeLlm = {
    chat: async (messages) => {
      llmPayloads.push(messages);
      return 'Resposta de teste do modelo.';
    },
    embed: async () => null,
  };
  const rag = new RagService(options.searchPrisma ?? prisma, fakeLlm);
  const calls = { search: [], generate: [] };
  const origSearch = rag.search.bind(rag);
  const origGenerate = rag.generate.bind(rag);
  rag.search = async (q, limit, history, scope) => {
    calls.search.push({ q, limit, history: history.map((h) => ({ ...h })), scope });
    return origSearch(q, limit, history, scope);
  };
  rag.generate = async (q, context, history) => {
    calls.generate.push({ q, context, history: history.map((h) => ({ ...h })) });
    return origGenerate(q, context, history);
  };
  const controller = new ChatController(rag, options.prisma ?? prisma, orgs, privacy);
  return { controller, calls, llmPayloads };
}

async function createConversationWithHistory() {
  const conv = await prisma.conversation.create({
    data: { userId, orgId: org1Id, title: 'conv historico' },
  });
  const base = Date.now() - 100000;
  const oldUserCpf = 'Meu CPF antigo e 123.456.789-09';
  const oldAssistantCnpj = 'CNPJ antigo 12.345.678/0001-90 e telefone (11) 98765-4321';
  const oldUserPlain = 'Pergunta antiga sem dados sensiveis sobre CBS';
  await prisma.message.create({
    data: { conversationId: conv.id, role: 'user', content: oldUserCpf, createdAt: new Date(base) },
  });
  await prisma.message.create({
    data: {
      conversationId: conv.id,
      role: 'assistant',
      content: oldAssistantCnpj,
      createdAt: new Date(base + 1000),
    },
  });
  await prisma.message.create({
    data: { conversationId: conv.id, role: 'user', content: oldUserPlain, createdAt: new Date(base + 2000) },
  });
  return { conv, oldUserCpf, oldAssistantCnpj, oldUserPlain };
}

function allPayloadText(payloads) {
  return payloads
    .flat()
    .map((m) => m.content)
    .join('\n');
}

test('06 chat Privacy Guard: nova mensagem com CPF e email e mascarada antes do modelo (A, B)', async () => {
  const { controller, llmPayloads } = makeController();
  const rawCpf = '111.222.333-44';
  const rawEmail = 'novo@exemplo.com';
  const res = await controller.send(
    { message: `conteudo tributario permitido: meu CPF novo e ${rawCpf} e o email ${rawEmail}`, orgId: org1Id },
    { user: { id: userId } },
  );
  assert.ok(res.reply);
  assert.ok(llmPayloads.length > 0, 'o modelo deve ser chamado');
  const payload = allPayloadText(llmPayloads);
  assert.ok(!payload.includes(rawCpf), 'CPF novo nao pode chegar ao modelo');
  assert.ok(!payload.includes(rawEmail), 'email novo nao pode chegar ao modelo');
  assert.ok(payload.includes('***.***.***-**'));
  assert.ok(payload.includes('[email mascarado]'));
});

test('06 chat Privacy Guard: historico antigo com CPF, CNPJ e telefone e mascarado antes do RAG (C, D, E, H)', async () => {
  const { conv, oldUserCpf, oldAssistantCnpj } = await createConversationWithHistory();
  const { controller, calls, llmPayloads } = makeController();
  const res = await controller.send(
    { message: 'continuando a conversa sobre conteudo tributario permitido', conversationId: conv.id },
    { user: { id: userId } },
  );
  assert.ok(res.reply);
  assert.equal(calls.search.length, 1);
  assert.equal(calls.generate.length, 1);
  const historyPassed = calls.search[0].history;
  const serialized = JSON.stringify(historyPassed);
  for (const secret of ['123.456.789-09', '12.345.678/0001-90', '98765-4321']) {
    assert.ok(!serialized.includes(secret), `historico nao pode conter dado em claro: ${secret}`);
    assert.ok(!allPayloadText(llmPayloads).includes(secret), `payload do LLM nao pode conter: ${secret}`);
  }
  assert.ok(serialized.includes('***.***.***-**'));
  assert.ok(serialized.includes('**.***.***/****-**'));
  assert.ok(serialized.includes('[telefone mascarado]'));

  // Historico armazenado nao foi alterado indevidamente; apenas leitura mascara.
  const stored = await prisma.message.findFirst({
    where: { conversationId: conv.id, role: 'user', content: oldUserCpf },
  });
  assert.ok(stored, 'mensagem antiga permanece armazenada sem alteracao');
  const storedAssistant = await prisma.message.findFirst({
    where: { conversationId: conv.id, role: 'assistant', content: oldAssistantCnpj },
  });
  assert.ok(storedAssistant, 'mensagem antiga do assistente permanece armazenada');
});

test('06 chat Privacy Guard: ordem e papel das mensagens historicas sao preservados (F, G)', async () => {
  const conv = await prisma.conversation.create({
    data: { userId, orgId: org1Id, title: 'conv ordem' },
  });
  const base = Date.now() - 50000;
  await prisma.message.create({ data: { conversationId: conv.id, role: 'user', content: 'primeira', createdAt: new Date(base) } });
  await prisma.message.create({ data: { conversationId: conv.id, role: 'assistant', content: 'segunda', createdAt: new Date(base + 1000) } });
  await prisma.message.create({ data: { conversationId: conv.id, role: 'user', content: 'terceira', createdAt: new Date(base + 2000) } });

  const { controller, calls } = makeController();
  await controller.send({ message: 'quarta sobre conteudo tributario permitido', conversationId: conv.id }, { user: { id: userId } });
  const history = calls.generate[0].history;
  assert.deepEqual(
    history.map((h) => h.role),
    ['user', 'assistant', 'user'],
  );
  assert.deepEqual(
    history.map((h) => h.content),
    ['primeira', 'segunda', 'terceira'],
  );
});

test('06 chat Privacy Guard: mensagem sem dados sensiveis permanece inalterada (J)', async () => {
  const { controller, llmPayloads } = makeController();
  const message = 'Qual o prazo para emitir a nota fiscal de servico sobre conteudo tributario permitido?';
  await controller.send({ message, orgId: org1Id }, { user: { id: userId } });
  const payload = allPayloadText(llmPayloads);
  assert.ok(payload.includes(message));
});

test('06 chat Privacy Guard: isolamento por organizacao permanece no historico e na busca (I)', async () => {
  const { conv, oldUserCpf } = await createConversationWithHistory();
  const { controller, calls } = makeController();
  const res = await controller.send(
    { message: 'conteudo tributario', conversationId: conv.id, orgId: org2Id },
    { user: { id: userId } },
  );
  assert.equal(calls.search[0].scope.orgIds.length, 1);
  assert.equal(calls.search[0].scope.orgIds[0], org1Id, 'conversa vinculada a org1 prevalece sobre DTO');
  assert.ok(!res.sources.some((s) => s.title === 'DocOrg2'), 'nao pode vazar documento de outra org');
  assert.ok(JSON.stringify(calls.search[0].history).includes('***.***.***-**'));
  const convReload = await prisma.conversation.findUnique({ where: { id: conv.id } });
  assert.equal(convReload.orgId, org1Id);
  const oldStored = await prisma.message.findFirst({
    where: { conversationId: conv.id, role: 'user', content: oldUserCpf },
  });
  assert.ok(oldStored, 'historico armazenado permanece inalterado');
});

test('06 chat: leitura de historico mascara dados antigos sem apagar do banco', async () => {
  const { conv } = await createConversationWithHistory();
  const { controller } = makeController();
  const detail = await controller.getConversation(conv.id, { user: { id: userId } });
  const contents = detail.conversation.messages.map((m) => m.content).join('\n');
  assert.ok(!contents.includes('123.456.789-09'));
  assert.ok(!contents.includes('12.345.678/0001-90'));
  assert.ok(!contents.includes('98765-4321'));
  assert.ok(contents.includes('***.***.***-**'));
  const rawCount = await prisma.message.count({
    where: { conversationId: conv.id, content: { contains: '123.456.789-09' } },
  });
  assert.equal(rawCount, 1, 'registro antigo permanece no banco ate exclusao');
});

test('06 chat: falha de persistencia e registrada e sinalizada sem derrubar a resposta', async () => {
  const conv = await prisma.conversation.create({
    data: { userId, orgId: org1Id, title: 'conv falha' },
  });
  const failingPrisma = new Proxy(prisma, {
    get(target, prop) {
      if (prop === 'message') {
        return {
          createMany: async () => {
            throw Object.assign(new Error('falha simulada com CPF 123.456.789-09'), { code: 'P2002' });
          },
          findMany: async (args) => target.message.findMany(args),
        };
      }
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const { controller } = makeController({ prisma: failingPrisma });
  const res = await controller.send(
    { message: 'pergunta sobre conteudo tributario permitido com CPF 123.456.789-09', conversationId: conv.id },
    { user: { id: userId } },
  );
  assert.ok(res.reply, 'resposta ainda e devolvida');
  assert.equal(res.persisted, false, 'falha de persistencia e sinalizada');
  const count = await prisma.message.count({ where: { conversationId: conv.id } });
  assert.equal(count, 0, 'nenhum historico parcial deve ser gravado');
});
