import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '../node_modules/@prisma/client/index.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { RagService } from '../dist/rag/rag.service.js';
import { WebSearchService, parseDuckDuckGoHtml } from '../dist/rag/web-search.service.js';
import { ChatController } from '../dist/chat/chat.controller.js';
import { PrivacyService } from '../dist/privacy/privacy.service.js';
import { OrganizationsService } from '../dist/organizations/organizations.service.js';
import { AuditService } from '../dist/audit/audit.service.js';
import { ProposalsService } from '../dist/proposals/proposals.service.js';
import { LlmService } from '../dist/llm/llm.service.js';
import { DecisionEngine } from '../dist/chat/decision-engine.js';

const BACKEND = path.resolve('.');
let TMP_DIR = '';
let prisma = null;
let phoneCounter = 0;

const ENV_KEYS = [
  'OLLAMA_URL', 'OLLAMA_MODEL', 'OLLAMA_EMBED_MODEL',
  'WEB_SEARCH_ENABLED', 'WEB_SEARCH_MAX_RESULTS', 'WEB_SEARCH_PAGE_CHARS',
  'SEARXNG_URL', 'BRAVE_SEARCH_API_KEY', 'TAVILY_API_KEY',
  'LLM_PROVIDER', 'LLM_API_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL', 'LLM_FAST_MODEL',
  'LLM_EMBED_PROVIDER', 'LLM_MAX_CONCURRENCY', 'LLM_MAX_QUEUE', 'LLM_TIMEOUT_MS', 'LLM_EMBED_TIMEOUT_MS',
  'AI_CREDENTIALS_KEY',
];
const ORIGINAL_ENV = {};

function snapshotEnv() {
  for (const k of ENV_KEYS) {
    if (process.env[k] !== undefined) ORIGINAL_ENV[k] = process.env[k];
  }
  for (const k of ENV_KEYS) delete process.env[k];
}

function restoreEnv() {
  for (const k of ENV_KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) process.env[k] = v;
}

before(async () => {
  snapshotEnv();
  TMP_DIR = mkdtempSync(path.join(tmpdir(), 'tributai-stage10-'));
  const dbPath = path.join(TMP_DIR, 'test.db');
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
    stdio: 'ignore',
  });
  prisma = new PrismaClient({ datasources: { db: { url: `file:${dbPath}` } } });
});

after(async () => {
  if (prisma) {
    try { await prisma.$disconnect(); } catch {}
  }
  if (TMP_DIR) {
    try { rmSync(TMP_DIR, { recursive: true, force: true }); } catch {}
  }
  restoreEnv();
});

async function createUser(role = 'USER') {
  phoneCounter++;
  return prisma.user.create({
    data: { phone: `stage10-${Date.now()}-${phoneCounter}`, passwordHash: 'x', role, active: true },
  });
}

function fakeLlm(overrides = {}) {
  return {
    chat: async () => 'Resposta de teste.',
    embed: async () => null,
    chatStream: async function* () { yield 'Resposta'; },
    ...overrides,
  };
}

test('Stage10 RAG: expansão por sinônimos encontra documento sem termo original', async () => {
  const rag = new RagService(prisma, fakeLlm());
  await prisma.document.create({
    data: {
      title: 'Manual de emissão',
      content: 'A nota fiscal eletrônica deve ser emitida após a autorização do certificado digital.',
      status: 'ready',
      chunkCount: 1,
      chunks: {
        create: [{ content: 'A nota fiscal eletronica deve ser emitida após a autorizacao do certificado digital.', position: 0 }],
      },
    },
  });
  const res = await rag.search('nfe', 5, []);
  assert.ok(res.length > 0, 'consulta por abreviação deve recuperar o trecho via expansão');
  assert.equal(res[0].documentTitle, 'Manual de emissão');
  assert.equal(res[0].kind, 'base');
});

test('Stage10 RAG: índice lexical em cache evita reconstrução a cada pergunta', async () => {
  const rag = new RagService(prisma, fakeLlm());
  const first = await rag.search('nota fiscal eletrônica', 5, []);
  assert.ok(first.length > 0);
  assert.ok(rag.indexCache.size > 0, 'índice deve ficar em cache');
  const cached = rag.indexCache.get('global');
  await rag.search('nota fiscal eletrônica', 5, []);
  assert.equal(rag.indexCache.get('global'), cached, 'segunda busca deve reutilizar o mesmo índice');
  rag.invalidateIndex();
  assert.equal(rag.indexCache.size, 0, 'invalidateIndex limpa o cache');
});

test('Stage10 RAG: embeddings guardam modelo/dimensão e reindexação corrige inconsistências', async () => {
  process.env.OLLAMA_EMBED_MODEL = 'fake-embed';
  const rag = new RagService(prisma, fakeLlm({ embed: async () => [1, 0, 0] }));
  const created = await rag.ingest('Doc Embedding', 'Conteudo para embedding de teste.', undefined, 'knowledge');
  const chunk = await prisma.chunk.findFirst({ where: { documentId: created.id } });
  assert.ok(chunk);
  assert.equal(chunk.embeddingModel, 'fake-embed');
  assert.equal(chunk.embeddingDim, 3);

  let stats = await rag.embeddingStats();
  assert.equal(stats.configuredModel, 'fake-embed');
  assert.ok(stats.withEmbedding >= 1);
  assert.equal(stats.inconsistent, 0, 'chunk recém-gerado está consistente com o modelo atual');
  assert.ok(stats.withoutEmbedding >= 1, 'chunks sem embedding são reportados');

  process.env.OLLAMA_EMBED_MODEL = 'outro-embed';
  stats = await rag.embeddingStats();
  assert.ok(stats.inconsistent >= 1, 'modelo diferente marca embedding como inconsistente');
  const reindexed = await rag.reindexEmbeddings();
  assert.equal(reindexed.ok, true);
  assert.equal(reindexed.model, 'outro-embed');
  assert.ok(reindexed.updated >= 1);
  const after = await prisma.chunk.findUnique({ where: { id: chunk.id } });
  assert.equal(after.embeddingModel, 'outro-embed');
  assert.equal(after.embeddingDim, 3);
  delete process.env.OLLAMA_EMBED_MODEL;
});

test('Stage10 Web: parser do DuckDuckGo extrai múltiplos resultados e filtra URLs privadas', async () => {
  const html = `
    <div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=http%3A%2F%2F127.0.0.1%2Fadmin">Privado</a>
      <a class="result__snippet">nao deve ser usado</a></div>
    <div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2F93.184.216.34%2Fartigo">Artigo Tributario</a>
      <a class="result__snippet">Resumo juridico</a></div>`;
  const parsed = parseDuckDuckGoHtml(html);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[1].title, 'Artigo Tributario');
  assert.equal(parsed[1].url, 'https://93.184.216.34/artigo');

  process.env.WEB_SEARCH_ENABLED = 'true';
  process.env.WEB_SEARCH_MAX_RESULTS = '2';
  process.env.WEB_SEARCH_PAGE_CHARS = '600';
  const pageHtml = `<html><head><title>Artigo Tributario</title></head><body><main>${'Conteudo oficial sobre tributos e obrigacoes fiscais. '.repeat(12)}</main></body></html>`;
  const fetched = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    fetched.push(u);
    if (u.includes('duckduckgo')) return { ok: true, status: 200, text: async () => html };
    if (u.includes('wikipedia')) return { ok: true, status: 200, json: async () => ({ query: { search: [] } }) };
    if (u.startsWith('https://93.184.216.34')) {
      const buf = new TextEncoder().encode(pageHtml);
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
        arrayBuffer: async () => buf.buffer,
      };
    }
    return { ok: false, status: 404, headers: new Headers(), text: async () => '' };
  };
  try {
    const web = new WebSearchService();
    const results = await web.search('tributos');
    assert.equal(results.length, 1, 'URL privada deve ser filtrada');
    assert.equal(results[0].url, 'https://93.184.216.34/artigo');
    assert.ok(results[0].content.includes('Conteudo oficial'));
    assert.ok(!fetched.some((u) => u.includes('127.0.0.1')), 'não deve acessar endereço privado');
  } finally {
    globalThis.fetch = origFetch;
    delete process.env.WEB_SEARCH_ENABLED;
    delete process.env.WEB_SEARCH_MAX_RESULTS;
    delete process.env.WEB_SEARCH_PAGE_CHARS;
  }
});

test('Stage10 Chat: sem documento responde geral e só propõe lacuna após recorrência', async () => {
  process.env.WEB_SEARCH_ENABLED = 'false';
  process.env.AI_CREDENTIALS_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const user = await createUser();
  const llm = fakeLlm({ chat: async () => 'A capital da França é Paris. Resposta geral.' });
  const rag = new RagService(prisma, llm);
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  const privacy = new PrivacyService();
  const proposals = new ProposalsService(prisma, orgs, audit, rag);
  const controller = new ChatController(rag, prisma, orgs, privacy, proposals);

  try {
    const responses = [];
    for (let i = 0; i < 4; i++) {
      responses.push(await controller.send(
        { message: 'Qual é a capital da França?' },
        { user: { id: user.id } },
      ));
    }
    assert.equal(responses[0].mode, 'general');
    assert.ok(responses[0].reply.includes('Paris'));
    assert.equal(responses[0].proposalId, undefined);
    assert.ok(responses[2].proposalId, 'deve criar proposta após três ocorrências no escopo do usuário');
    assert.equal(responses[3].proposalId, undefined, 'cooldown impede propostas duplicadas');
    const proposal = await prisma.knowledgeProposal.findUnique({ where: { id: responses[2].proposalId } });
    assert.equal(proposal.status, 'pending_review');
    assert.equal(proposal.origin, 'general');
    const signal = await prisma.knowledgeGapSignal.findFirst({ where: { scopeKey: `user:${user.id}` } });
    assert.equal(signal.occurrences, 4);
    assert.match(signal.questionHash, /^[a-f0-9]{64}$/);
  } finally {
    delete process.env.WEB_SEARCH_ENABLED;
    delete process.env.AI_CREDENTIALS_KEY;
  }
});

test('Stage10.2 Decision Engine: classifica social, conhecimento geral, pesquisa atual e pede contexto fiscal', () => {
  const engine = new DecisionEngine();
  assert.equal(engine.classify('Oi, tudo bem?').route, 'direct');
  assert.equal(engine.classify('O que é uma nota fiscal?').route, 'internal-first');
  assert.equal(engine.classify('Qual é a capital da França?').route, 'general');
  assert.equal(engine.classify('Qual CST devo usar?').route, 'clarify');
  assert.equal(engine.classify('Pesquise a legislação tributária vigente na internet.').route, 'web-first');
});

test('Stage10.2 Decision Engine: social, geral e esclarecimento não consultam recuperação', async () => {
  const user = await createUser();
  const calls = { internal: 0, web: 0 };
  const fakeRag = {
    personaPrompt: async () => undefined,
    search: async () => { calls.internal++; return []; },
    searchWeb: async () => { calls.web++; return []; },
    generateDirect: async () => 'Olá! Como posso ajudar?',
    generateGeneral: async () => 'Resposta conceitual.',
  };
  const controller = new ChatController(fakeRag, prisma, new OrganizationsService(prisma, new AuditService(prisma)), new PrivacyService());
  assert.equal((await controller.send({ message: 'Oi' }, { user: { id: user.id } })).mode, 'direct');
  assert.equal((await controller.send({ message: 'Qual é a capital da França?' }, { user: { id: user.id } })).mode, 'general');
  const clarification = await controller.send({ message: 'Qual CST devo usar?' }, { user: { id: user.id } });
  assert.equal(clarification.mode, 'clarify');
  assert.match(clarification.reply, /descrição e finalidade/i);
  assert.deepEqual(calls, { internal: 0, web: 0 });
});

test('Stage10.2 Chat: consulta tributária compara base interna e fonte web quando disponíveis', async () => {
  const user = await createUser();
  const internal = { chunkId: 'internal-1', content: 'Regra da base', score: 0.8, documentTitle: 'Manual interno', source: null, documentType: 'knowledge' };
  const external = { chunkId: 'web-1', content: 'Regra publicada', score: 0.9, documentTitle: 'Fonte oficial', source: 'https://receita.gov.br/regra', documentType: 'web' };
  const fakeRag = {
    personaPrompt: async () => undefined,
    search: async () => [internal],
    searchWeb: async () => [external],
    generateHybrid: async () => 'Comparei as duas fontes.',
  };
  const controller = new ChatController(fakeRag, prisma, new OrganizationsService(prisma, new AuditService(prisma)), new PrivacyService());
  const result = await controller.send({ message: 'Como calcular o ICMS?' }, { user: { id: user.id } });
  assert.equal(result.mode, 'hybrid');
  assert.deepEqual(result.sources.map((source) => source.kind), ['base', 'web']);
});

test('Stage10.2 RAG: prompt híbrido cita as mesmas etiquetas B/W expostas às fontes', () => {
  const rag = new RagService(prisma, fakeLlm());
  const messages = rag.buildHybridMessages('pergunta', [
    { chunkId: 'internal-1', content: 'Regra da base', score: 0.8, documentTitle: 'Manual interno', source: null, documentType: 'knowledge' },
  ], [
    { chunkId: 'web-1', content: 'Regra publicada', score: 0.9, documentTitle: 'Fonte oficial', source: 'https://receita.gov.br/regra', documentType: 'web' },
  ]);
  assert.match(messages[0].content, /\[B1\].*Manual interno/);
  assert.match(messages[0].content, /\[W1\].*Fonte oficial/);
  assert.match(messages[0].content, /cite cada afirmação com seus identificadores/i);
});

test('Stage10.2 Organizações: só membros ativos veem orgs e ADMIN pode listar/remover vínculos', async () => {
  const orgAdmin = await createUser();
  const member = await createUser();
  const inactiveMember = await createUser();
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  const organization = await prisma.organization.create({ data: { name: `Org ${Date.now()}`, slug: `org-${Date.now()}` } });
  await prisma.membership.create({ data: { userId: orgAdmin.id, orgId: organization.id, role: 'ADMIN', active: true } });
  await prisma.membership.create({ data: { userId: member.id, orgId: organization.id, role: 'USER', active: true } });
  await prisma.membership.create({ data: { userId: inactiveMember.id, orgId: organization.id, role: 'USER', active: false } });
  const hidden = await prisma.organization.create({
    data: { name: `Inactive ${Date.now()}`, slug: `inactive-${Date.now()}`, status: 'inactive' },
  });
  await prisma.membership.create({ data: { userId: orgAdmin.id, orgId: hidden.id, role: 'ADMIN', active: true } });

  assert.deepEqual((await orgs.listUserOrgs(orgAdmin.id)).map((item) => item.orgId), [organization.id]);
  const members = await orgs.listMembers(orgAdmin.id, organization.id);
  assert.deepEqual(members.map((item) => item.userId).sort(), [member.id, orgAdmin.id].sort());
  await assert.rejects(() => orgs.listMembers(member.id, organization.id), /Permissão insuficiente/);
  assert.deepEqual(await orgs.removeOrganizationMember(orgAdmin.id, member.id, organization.id), { removed: true });
  await assert.rejects(() => orgs.removeOrganizationMember(orgAdmin.id, orgAdmin.id, organization.id), /pelo menos um administrador/i);
});

test('Stage10 Chat: streaming emite eventos meta, sources, token e done', async () => {
  process.env.WEB_SEARCH_ENABLED = 'false';
  const user = await createUser();
  const privacy = new PrivacyService();
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  const fakeRag = {
    search: async () => [],
    searchWeb: async () => [],
    buildContextMessages: () => [],
    buildGeneralMessages: () => [{ role: 'system', content: 's' }, { role: 'user', content: 'q' }],
    buildWebMessages: () => [],
    streamReply: async function* () {
      yield 'Ola';
      yield ' mundo';
    },
    generateGeneral: async () => 'Ola mundo',
    generate: async () => 'base',
    generateFromWeb: async () => 'web',
  };
  const controller = new ChatController(fakeRag, prisma, orgs, privacy);
  const writes = [];
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    write(chunk) { writes.push(chunk); },
    end() { this.ended = true; },
  };
  await controller.stream({ message: 'pergunta geral' }, { user: { id: user.id } }, res);
  const raw = writes.join('');
  const events = raw
    .split('\n\n')
    .filter((b) => b.includes('data:'))
    .map((b) => JSON.parse(b.slice(b.indexOf('data:') + 5).trim()));
  const names = events.map((e) => e.event);
  assert.ok(names.includes('meta'));
  assert.ok(names.includes('sources'));
  assert.ok(names.includes('token'));
  assert.equal(names[names.length - 1], 'done');
  const done = events[events.length - 1];
  assert.equal(done.reply, 'Ola mundo');
  assert.equal(done.mode, 'general');
  assert.equal(done.persisted, true);
  assert.equal(res.headers['Content-Type'], 'text/event-stream; charset=utf-8');
  delete process.env.WEB_SEARCH_ENABLED;
});

test('Stage10 Propostas: autor não aprova; administrador aprova e cria documento na base', async () => {
  const author = await createUser('USER');
  const admin = await createUser('SUPER_ADMIN');
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  const rag = new RagService(prisma, fakeLlm());
  const proposals = new ProposalsService(prisma, orgs, audit, rag);

  const created = await proposals.create({
    userId: author.id,
    title: 'Regra de teste proposta',
    content: 'Conteudo proposto sobre prazo de emissao de nota fiscal.',
    question: 'qual o prazo?',
    origin: 'chat',
    sources: [{ title: 'Fonte', url: 'https://93.184.216.34/artigo', kind: 'web' }],
  });
  assert.equal(created.status, 'pending_review');
  assert.equal(created.sources.length, 1);

  await assert.rejects(
    () => proposals.approve(author.id, created.id, {}),
    /autor não pode aprovar/,
  );
  const approved = await proposals.approve(admin.id, created.id, {});
  assert.equal(approved.status, 'approved');
  assert.ok(approved.documentId);
  const doc = await prisma.document.findUnique({ where: { id: approved.documentId }, include: { chunks: true } });
  assert.ok(doc);
  assert.equal(doc.title, 'Regra de teste proposta');
  assert.ok(doc.chunks.length > 0);
  assert.equal(doc.source, `proposta:${created.id}`);

  const second = await proposals.create({
    userId: author.id,
    title: 'Proposta rejeitada',
    content: 'Conteudo que sera rejeitado.',
    origin: 'manual',
  });
  const rejected = await proposals.reject(admin.id, second.id, 'fora do escopo');
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.reviewNote, 'fora do escopo');
});

test('Stage10 LLM: provedor compatível com OpenAI é usado conforme configuração', async () => {
  process.env.LLM_PROVIDER = 'openai';
  process.env.LLM_API_KEY = 'chave-teste';
  process.env.LLM_API_BASE_URL = 'https://api.exemplo.test/v1';
  process.env.LLM_MODEL = 'modelo-teste';
  const llm = new LlmService();
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return {
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'resposta openai' } }] }),
    };
  };
  try {
    const reply = await llm.chat([{ role: 'user', content: 'oi' }]);
    assert.equal(reply, 'resposta openai');
    assert.equal(calls[0].url, 'https://api.exemplo.test/v1/chat/completions');
    assert.equal(calls[0].body.model, 'modelo-teste');
    const info = llm.getProviderInfo();
    assert.equal(info.provider, 'openai');
    assert.equal(info.apiConfigured, true);
  } finally {
    globalThis.fetch = origFetch;
    for (const k of ['LLM_PROVIDER', 'LLM_API_KEY', 'LLM_API_BASE_URL', 'LLM_MODEL']) delete process.env[k];
  }
});

test('Stage10 LLM: streaming entrega tokens progressivos (Ollama NDJSON e OpenAI SSE)', async () => {
  const origFetch = globalThis.fetch;
  const makeRes = (text) => ({
    ok: true,
    status: 200,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    }),
  });
  try {
    process.env.LLM_PROVIDER = 'ollama';
    process.env.OLLAMA_URL = 'http://ollama.teste';
    const ollama = new LlmService();
    globalThis.fetch = async () => makeRes(
      `${JSON.stringify({ message: { content: 'Ola' }, done: false })}\n` +
      `${JSON.stringify({ message: { content: ' mundo' }, done: true })}\n`,
    );
    let out = '';
    for await (const token of ollama.chatStream([{ role: 'user', content: 'oi' }])) out += token;
    assert.equal(out, 'Ola mundo');

    process.env.LLM_PROVIDER = 'openai';
    process.env.LLM_API_BASE_URL = 'https://api.exemplo.test/v1';
    process.env.LLM_API_KEY = 'k';
    const openai = new LlmService();
    globalThis.fetch = async () => makeRes(
      'data: {"choices":[{"delta":{"content":"Oi"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":"!"}}]}\n\n' +
      'data: [DONE]\n\n',
    );
    let out2 = '';
    for await (const token of openai.chatStream([{ role: 'user', content: 'oi' }])) out2 += token;
    assert.equal(out2, 'Oi!');
  } finally {
    globalThis.fetch = origFetch;
    for (const k of ['LLM_PROVIDER', 'LLM_API_BASE_URL', 'LLM_API_KEY', 'OLLAMA_URL']) delete process.env[k];
  }
});
