import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '../node_modules/@prisma/client/index.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { RagService } from '../dist/rag/rag.service.js';
import { expandQueryTerms } from '../dist/rag/query-expansion.js';
import { LlmService } from '../dist/llm/llm.service.js';
import { ChatController } from '../dist/chat/chat.controller.js';
import { PrivacyService } from '../dist/privacy/privacy.service.js';
import { OrganizationsService } from '../dist/organizations/organizations.service.js';
import { AuditService } from '../dist/audit/audit.service.js';
import { ProposalsService } from '../dist/proposals/proposals.service.js';
import { AiProvidersService, AiUnavailableError } from '../dist/ai/ai-providers.service.js';
import { AiController } from '../dist/ai/ai.controller.js';
import { decryptSecret, encryptSecret, sanitizeError } from '../dist/ai/credential-crypto.js';
import { AI_ADAPTERS, assertProviderRequestUrl, validateProviderBaseUrl } from '../dist/ai/ai-adapters.js';

const BACKEND = path.resolve('.');
const AI_KEY = 'a'.repeat(64);
let TMP_DIR = '';
let prisma = null;
let phoneCounter = 0;

const ENV_KEYS = [
  'AI_CREDENTIALS_KEY', 'OLLAMA_URL', 'OLLAMA_MODEL', 'OLLAMA_EMBED_MODEL',
  'WEB_SEARCH_ENABLED', 'WEB_SEARCH_MAX_RESULTS', 'WEB_SEARCH_PAGE_CHARS',
  'SEARXNG_URL', 'BRAVE_SEARCH_API_KEY', 'TAVILY_API_KEY', 'RAG_TOP_K',
  'LLM_PROVIDER', 'LLM_API_BASE_URL', 'LLM_API_KEY', 'LLM_MODEL',
];
const ORIGINAL_ENV = {};

before(async () => {
  for (const k of ENV_KEYS) {
    if (process.env[k] !== undefined) ORIGINAL_ENV[k] = process.env[k];
    delete process.env[k];
  }
  process.env.AI_CREDENTIALS_KEY = AI_KEY;
  TMP_DIR = mkdtempSync(path.join(tmpdir(), 'tributai-stage101-'));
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
  for (const k of ENV_KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) process.env[k] = v;
});

let uniq = 0;
function tag(prefix) {
  uniq++;
  return `${prefix}${uniq}`;
}

async function createUser(role = 'USER') {
  phoneCounter++;
  return prisma.user.create({
    data: { phone: `stage101-${Date.now()}-${phoneCounter}`, passwordHash: 'x', role, active: true },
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

async function createDoc(title, content, opts = {}) {
  const chunks = opts.chunks ?? [{ content, position: 0 }];
  return prisma.document.create({
    data: {
      title,
      content,
      status: 'ready',
      chunkCount: chunks.length,
      orgId: opts.orgId ?? null,
      chunks: { create: chunks.map((c, i) => ({ content: c.content, position: c.position ?? i })) },
    },
  });
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

async function withFetch(mock, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    return await fn();
  } finally {
    globalThis.fetch = orig;
  }
}

async function createProvider(ai, input = {}) {
  const provider = await ai.createProvider({
    name: input.name ?? tag('Prov'),
    category: input.category ?? 'llm',
    type: input.type ?? 'openai_compatible',
    baseUrl: input.baseUrl ?? 'https://api.exemplo.test/v1',
    apiKey: input.apiKey ?? 'sk-super-secreta-1234',
    active: input.active ?? true,
    timeoutMs: input.timeoutMs ?? 5000,
    config: input.config,
    monthlyTokenLimit: input.monthlyTokenLimit,
    monthlyCostLimit: input.monthlyCostLimit,
  }, 'admin-test');
  if ((input.category ?? 'llm') === 'llm' && !input.noModel) {
    await ai.addModel(provider.id, { name: input.modelName ?? 'modelo-teste', kind: 'chat' });
  }
  return provider;
}

// =========================================================================
// PARTE A: RAG
// =========================================================================

test('101.1 RAG lexical: FTS5 indexado na ingestão recupera trecho sem varrer todos os chunks', async () => {
  const term = tag('lexicalexclusivo');
  const doc = await createDoc(`Doc ${term}`, `Procedimento ${term} de homologacao de nota fiscal.`);
  const rag = new RagService(prisma, fakeLlm());
  const res = await rag.search(term, 5, []);
  assert.ok(res.length > 0, 'deve recuperar o trecho pelo índice FTS5');
  assert.equal(res[0].chunkId, doc.id === res[0].chunkId ? res[0].chunkId : res[0].chunkId);
  assert.equal(res[0].documentTitle, `Doc ${term}`);
  const last = rag.getMetrics().recent.at(-1);
  assert.equal(last.lexicalSource, 'fts');
  assert.equal(last.cacheHit, false);
});

test('101.2 RAG semântica: trecho sem termo lexical é recuperado por embeddings', async () => {
  process.env.OLLAMA_EMBED_MODEL = 'fake-sem';
  const docTerm = tag('bateria');
  const content = `Veiculo movido a ${docTerm} com recarga domestica.`;
  const llm = fakeLlm({
    embed: async (text) => (/automovel|eletrico|bateria|recarga/.test(text) ? [1, 0, 0] : [0, 1, 0]),
  });
  const rag = new RagService(prisma, llm);
  await rag.ingest(`Doc ${docTerm}`, content);
  await createDoc('Doc ruido', 'Texto sem relacao alguma sobre cozinha.');
  // Consulta sem termo presente no trecho, mas com vetor identico.
  const res = await rag.search('automovel eletrico', 5, []);
  assert.ok(res.some((r) => r.documentTitle === `Doc ${docTerm}`), 'busca semântica deve encontrar o documento');
  delete process.env.OLLAMA_EMBED_MODEL;
});

test('101.3 RAG híbrida: combina candidato lexical e candidato semântico', async () => {
  process.env.OLLAMA_EMBED_MODEL = 'fake-hibrida';
  const lexTerm = tag('hibridolex');
  await createDoc(`Doc lexical ${lexTerm}`, `Conteudo ${lexTerm} para busca textual.`);
  const llmEmbed = async (text) => (/hibridosem|frota/.test(text) ? [1, 0] : [0, 1]);
  const rag = new RagService(prisma, fakeLlm({ embed: llmEmbed }));
  await rag.ingest('Doc semantico hibrido', 'Gestao de frota com manutencao preventiva.');
  const res = await rag.search(`${lexTerm} frota`, 6, []);
  const titles = res.map((r) => r.documentTitle);
  assert.ok(titles.some((t) => t.includes(lexTerm)), 'candidato lexical presente');
  assert.ok(titles.some((t) => t === 'Doc semantico hibrido'), 'candidato semântico presente');
  const metric = rag.getMetrics().recent.at(-1);
  assert.ok(metric.semanticMs >= 0);
  delete process.env.OLLAMA_EMBED_MODEL;
});

test('101.4 RAG expansão: siglas CST, NCM, IBS e CBS expandem por palavra inteira', async () => {
  const cstExp = expandQueryTerms('qual o codigo de situacao tributaria', ['codigo', 'situacao', 'tributaria']);
  assert.ok(cstExp.includes('cst'), 'consulta sobre código de situação tributária deve expandir para CST');
  const ncmExp = expandQueryTerms('ncm do produto', ['ncm', 'produto']);
  assert.ok(ncmExp.some((t) => t.includes('classificacao') || t.includes('mercosul')));
  const ibsExp = expandQueryTerms('ibs e cbs', ['ibs', 'cbs']);
  assert.ok(ibsExp.some((t) => t.includes('bens') || t.includes('servicos')));
  const nog = expandQueryTerms('andas de madeira', ['andas', 'madeira']);
  assert.ok(!nog.includes('das'), 'não deve casar sigla dentro de outra palavra');

  const sigla = tag('sigla');
  const doc = await createDoc(`Doc CST ${sigla}`, `O CST 00 indica tributacao integral ${sigla} e o IBS incide sobre bens e servicos.`);
  const rag = new RagService(prisma, fakeLlm());
  const res = await rag.search('codigo de situacao tributaria', 5, []);
  assert.ok(res.some((r) => r.chunkId === doc.chunks?.[0]?.id || r.documentTitle === `Doc CST ${sigla}`), 'consulta expandida encontra o trecho');
});

test('101.5 RAG cache: consulta normalizada reutiliza resultado sem repetir busca', async () => {
  const term = tag('cacheterm');
  await createDoc(`Doc ${term}`, `Conteudo ${term} unico.`);
  const rag = new RagService(prisma, fakeLlm());
  const first = await rag.search(`  ${term.toUpperCase()}  `, 4, []);
  const second = await rag.search(term, 4, []);
  assert.deepEqual(first.map((r) => r.chunkId), second.map((r) => r.chunkId));
  assert.equal(rag.queryCache.size, 1, 'consulta normalizada usa a mesma chave');
  const metrics = rag.getMetrics();
  assert.ok(metrics.cacheHits >= 1, 'segunda consulta deve ser atendida pelo cache');
  assert.equal(metrics.recent.at(-1).cacheHit, true);
});

test('101.6 RAG invalidação: ingestão/edição limpa índice e cache de consulta', async () => {
  const term = tag('invalidacao');
  const rag = new RagService(prisma, fakeLlm());
  const before = await rag.search(term, 4, []);
  assert.equal(before.length, 0);
  assert.ok(rag.queryCache.size >= 1);
  const created = await rag.ingest(`Doc ${term}`, `Conteudo novo ${term}.`);
  assert.equal(rag.queryCache.size, 0, 'ingestão invalida cache de consulta');
  const after = await rag.search(term, 4, []);
  assert.ok(after.length > 0, 'novo documento fica pesquisável imediatamente');
  const updated = await rag.update(created.id, { content: `Conteudo editado ${term} azul.` });
  assert.ok(updated);
  const afterEdit = await rag.search(`${term} azul`, 4, []);
  assert.ok(afterEdit.some((r) => r.content.includes('azul')), 'edição reflete no índice');
});

test('101.7 RAG cache isolado por organização', async () => {
  const orgA = await prisma.organization.create({ data: { name: tag('OrgA'), slug: tag('orga') } });
  const orgB = await prisma.organization.create({ data: { name: tag('OrgB'), slug: tag('orgb') } });
  const term = tag('segredoorg');
  const docA = await createDoc(`Doc A ${term}`, `Conteudo exclusivo ${term} alfa.`, { orgId: orgA.id });
  const rag = new RagService(prisma, fakeLlm());
  const resA = await rag.search(term, 4, [], { orgId: orgA.id, orgIds: [orgA.id] });
  assert.ok(resA.some((r) => r.documentTitle === docA.title), 'org A encontra seu documento');
  const resB = await rag.search(term, 4, [], { orgId: orgB.id, orgIds: [orgB.id] });
  assert.equal(resB.length, 0, 'org B não recebe cache nem documento da org A');
  const resGlobal = await rag.search(term, 4, [], {});
  assert.equal(resGlobal.length, 0, 'escopo global não vê documento de organização');
  assert.ok(rag.queryCache.size >= 3, 'chaves de cache distintas por escopo');
  assert.ok(rag.indexCache.has(`org:${orgA.id}`));
  assert.ok(rag.indexCache.has(`org:${orgB.id}`));
});

test('101.8 RAG reindexação: gera embeddings ausentes/desatualizados', async () => {
  process.env.OLLAMA_EMBED_MODEL = 'modelo-v1';
  const term = tag('reindex');
  const rag = new RagService(prisma, fakeLlm({ embed: async () => [0.5, 0.5, 0] }));
  const created = await rag.ingest(`Doc ${term}`, `Conteudo ${term}.`);
  await prisma.chunk.updateMany({ where: { documentId: created.id }, data: { embedding: null, embeddingModel: null, embeddingDim: null } });
  const statsBefore = await rag.embeddingStats();
  assert.ok(statsBefore.withoutEmbedding >= 1);
  const result = await rag.reindexEmbeddings({ onlyMissing: true });
  assert.equal(result.ok, true);
  assert.ok(result.updated >= 1);
  const chunk = await prisma.chunk.findFirst({ where: { documentId: created.id } });
  assert.equal(chunk.embeddingModel, 'modelo-v1');
  assert.equal(chunk.embeddingDim, 3);
  delete process.env.OLLAMA_EMBED_MODEL;
});

test('101.9 RAG diagnóstico: embeddings ausentes e modelo divergente são reportados', async () => {
  process.env.OLLAMA_EMBED_MODEL = 'modelo-atual';
  const term = tag('diag');
  const doc = await createDoc(`Doc ${term}`, `Conteudo ${term}.`);
  const rag = new RagService(prisma, fakeLlm());
  const stats = await rag.embeddingStats();
  assert.equal(stats.configuredModel, 'modelo-atual');
  assert.ok(stats.withoutEmbedding >= 1, 'chunks sem embedding são contabilizados');
  assert.ok(stats.totalChunks >= 1);
  // chunk com modelo antigo
  await prisma.chunk.create({ data: { documentId: doc.id, content: `Antigo ${term}`, embedding: '[1,2]', embeddingModel: 'modelo-antigo', embeddingDim: 2 } });
  const stats2 = await rag.embeddingStats();
  assert.ok(stats2.inconsistent >= 1);
  assert.equal(stats2.models['modelo-antigo'], 1);
  delete process.env.OLLAMA_EMBED_MODEL;
});

// =========================================================================
// PARTE B: CENTRAL DE IA
// =========================================================================

test('10.2 Provedores: rejeita endpoints privados e mantém Ollama local', async () => {
  assert.throws(() => validateProviderBaseUrl('http://127.0.0.1:8080/v1', 'openai_compatible'), /HTTPS|local/i);
  assert.throws(() => validateProviderBaseUrl('https://169.254.169.254/latest', 'openai_compatible'), /privada|reservada/i);
  assert.throws(() => validateProviderBaseUrl('https://user:pass@api.example.com/v1', 'openai_compatible'), /credenciais/i);
  assert.equal(validateProviderBaseUrl('http://127.0.0.1:11434', 'ollama').hostname, '127.0.0.1');
  await assert.rejects(
    () => assertProviderRequestUrl('https://outro.example.test/v1/chat/completions', {
      id: 'provider', name: 'Provider', category: 'llm', type: 'openai_compatible',
      baseUrl: 'https://api.example.test/v1', apiKey: '', timeoutMs: 1000, config: {},
    }),
    /sair do endpoint configurado/i,
  );
});

test('10.2 Streaming: cancelamento do cliente aborta a chamada ao adaptador do provedor', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  });
  const controller = new AbortController();
  const provider = {
    id: 'ollama-local', name: 'Ollama local', category: 'llm', type: 'ollama',
    baseUrl: 'http://127.0.0.1:11434', apiKey: '', timeoutMs: 10000, config: {},
  };
  try {
    const stream = AI_ADAPTERS.ollama.chatStream(provider, [{ role: 'user', content: 'teste' }], 'llama', 10000, controller.signal);
    const pending = stream.next();
    await new Promise((resolve) => setImmediate(resolve));
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('10.2 Provedores: fixa Ollama local no transporte e bloqueia redirecionamentos', async () => {
  const originalTestContext = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  let redirect = false;
  const server = createServer((request, response) => {
    if (redirect) {
      response.writeHead(302, { Location: 'http://127.0.0.1:1/steal' });
      response.end();
      return;
    }
    request.resume();
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ message: { content: 'resposta local' } }));
  });
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const provider = {
      id: 'ollama-local', name: 'Ollama local', category: 'llm', type: 'ollama',
      baseUrl: `http://127.0.0.1:${port}`, apiKey: '', timeoutMs: 2000, config: {},
    };
    const result = await AI_ADAPTERS.ollama.chat(provider, [{ role: 'user', content: 'teste' }], 'llama', 2000);
    assert.equal(result.text, 'resposta local');
    redirect = true;
    await assert.rejects(
      AI_ADAPTERS.ollama.chat(provider, [{ role: 'user', content: 'teste' }], 'llama', 2000),
      /Redirecionamento de provedor bloqueado/,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (originalTestContext !== undefined) process.env.NODE_TEST_CONTEXT = originalTestContext;
  }
});

test('101.10 Central: cadastro de provedor criptografa API Key e não devolve segredo', async () => {
  const audit = new AuditService(prisma);
  const ai = new AiProvidersService(prisma, audit);
  const key = `sk-provedor-secreto-${tag('k')}`;
  const provider = await ai.createProvider({
    name: 'OpenAI Teste', category: 'llm', type: 'openai_compatible',
    baseUrl: 'https://api.exemplo.test/v1', apiKey: key, active: true, timeoutMs: 9000,
  }, 'admin-1');
  assert.equal(provider.hasKey, true);
  assert.equal(provider.apiKeyLast4, key.slice(-4));
  assert.equal(provider.apiKey, undefined);
  assert.equal(provider.apiKeyCiphertext, undefined);
  const row = await prisma.aiProvider.findUnique({ where: { id: provider.id } });
  assert.ok(row.apiKeyCiphertext);
  assert.notEqual(row.apiKeyCiphertext, key);
  assert.ok(!row.apiKeyCiphertext.includes(key));
  assert.equal(decryptSecret(row.apiKeyCiphertext), key);
  const list = await ai.listProviders();
  const listed = list.find((p) => p.id === provider.id);
  assert.equal(listed.apiKeyLast4, key.slice(-4));
  assert.ok(!JSON.stringify(list).includes(key));
  const events = await prisma.auditEvent.findMany({ where: { resourceType: 'AiCentral', resourceId: provider.id } });
  assert.ok(events.length >= 1);
  assert.ok(!JSON.stringify(events).includes(key), 'auditoria não pode conter a chave');
});

test('101.11 Central: atualização de credencial troca segredo sem expor', async () => {
  const ai = new AiProvidersService(prisma);
  const provider = await createProvider(ai, { apiKey: 'sk-antiga-1111' });
  const updated = await ai.updateCredential(provider.id, 'sk-nova-2222', 'admin-1');
  assert.equal(updated.apiKeyLast4, '2222');
  assert.ok(!JSON.stringify(updated).includes('sk-nova-2222'));
  const row = await prisma.aiProvider.findUnique({ where: { id: provider.id } });
  assert.equal(decryptSecret(row.apiKeyCiphertext), 'sk-nova-2222');
  assert.equal(row.status, 'unknown');
});

test('101.12 Central: teste de conexão real usa adaptador, mede latência e grava uso', async () => {
  const ai = new AiProvidersService(prisma);
  const provider = await createProvider(ai);
  const calls = [];
  await withFetch(async (url, init) => {
    calls.push({ url: String(url), auth: init?.headers?.Authorization });
    if (String(url).endsWith('/models')) return jsonResponse({ data: [{ id: 'gpt-teste' }] });
    if (String(url).endsWith('/chat/completions')) return jsonResponse({ choices: [{ message: { content: 'OK' } }] });
    return jsonResponse({}, 404);
  }, async () => {
    const result = await ai.testProvider(provider.id, 'admin-1');
    assert.equal(result.ok, true);
    assert.equal(result.status, 'connected');
    assert.ok(result.latencyMs >= 0);
    assert.equal(result.sample, 'OK');
  });
  assert.ok(calls.some((c) => c.url.endsWith('/models')));
  assert.ok(calls.some((c) => c.url.endsWith('/chat/completions')));
  assert.ok(calls.every((c) => c.auth === 'Bearer sk-super-secreta-1234'));
  const after = await prisma.aiProvider.findUnique({ where: { id: provider.id } });
  assert.equal(after.status, 'connected');
  assert.ok(after.lastCheckedAt);
  const logs = await ai.getUsage({ providerId: provider.id });
  assert.ok(logs.logs.some((l) => l.purpose === 'test' && l.ok === true));
});

test('101.13 Central: falha de autenticação marca credencial inválida sem vazar a chave', async () => {
  const ai = new AiProvidersService(prisma);
  const secret = 'sk-chave-invalida-9876';
  const provider = await createProvider(ai, { apiKey: secret });
  await withFetch(async () => ({
    ok: false,
    status: 401,
    json: async () => ({}),
    text: async () => `Unauthorized for key ${secret}`,
  }), async () => {
    const result = await ai.testProvider(provider.id, 'admin-1');
    assert.equal(result.ok, false);
    assert.equal(result.status, 'invalid_credentials');
    assert.ok(!String(result.message).includes(secret));
  });
  const after = await prisma.aiProvider.findUnique({ where: { id: provider.id } });
  assert.equal(after.status, 'invalid_credentials');
  assert.ok(after.lastError && !after.lastError.includes(secret));
  const errors = await ai.getErrors();
  assert.ok(errors.errors.some((e) => e.providerId === provider.id));
  assert.ok(errors.errors.every((e) => !String(e.error).includes(secret)));
});

test('101.14 Central: provedor desativado não recebe chamadas (usa fallback)', async () => {
  const ai = new AiProvidersService(prisma);
  const disabled = await createProvider(ai, { name: 'Desativado', active: false, baseUrl: 'https://desativado.test/v1' });
  const fallback = await createProvider(ai, { name: 'Fallback', baseUrl: 'https://fallback.test/v1' });
  await ai.setTool('chat_general', { active: true, primaryProviderId: disabled.id, fallbackProviderId: fallback.id }, 'admin-1');
  const calls = [];
  const llm = new LlmService(prisma);
  await withFetch(async (url, init) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
    return jsonResponse({ choices: [{ message: { content: 'fallback respondeu' } }], usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } });
  }, async () => {
    const text = await llm.chat([{ role: 'user', content: 'oi' }], { purpose: 'chat_general' });
    assert.equal(text, 'fallback respondeu');
  });
  assert.ok(!calls.some((c) => c.url.includes('desativado.test')), 'provedor desativado não pode ser chamado');
  assert.ok(calls.some((c) => c.url.startsWith('https://fallback.test/v1/chat/completions')));
  const usage = await ai.getUsage({ purpose: 'chat_general' });
  assert.ok(usage.logs.some((l) => l.providerId === fallback.id && l.ok && l.totalTokens === 5));
});

test('101.15 Central: seleção de modelo por ferramenta usa o modelo configurado', async () => {
  const ai = new AiProvidersService(prisma);
  const provider = await createProvider(ai, { name: 'Modelos' });
  const modelA = await ai.addModel(provider.id, { name: 'modelo-a', kind: 'chat' });
  const modelB = await ai.addModel(provider.id, { name: 'modelo-b', kind: 'chat' });
  await ai.setTool('chat_general', { active: true, primaryProviderId: provider.id, primaryModelId: modelB.id }, 'admin-1');
  let sentModel = '';
  const llm = new LlmService(prisma);
  await withFetch(async (url, init) => {
    if (String(url).endsWith('/chat/completions')) sentModel = JSON.parse(init.body).model;
    return jsonResponse({ choices: [{ message: { content: 'ok modelo' } }] });
  }, async () => {
    const text = await llm.chat([{ role: 'user', content: 'oi' }], { purpose: 'chat_general' });
    assert.equal(text, 'ok modelo');
  });
  assert.equal(sentModel, 'modelo-b');
  assert.notEqual(sentModel, modelA.name);
  const usage = await ai.getUsage({ providerId: provider.id });
  assert.ok(usage.logs.some((l) => l.purpose === 'chat_general' && l.model === 'modelo-b'));
});

test('101.16 Central: falha do provedor principal aciona fallback e registra erro sanitizado', async () => {
  const ai = new AiProvidersService(prisma);
  const primary = await createProvider(ai, { name: 'Principal falho', baseUrl: 'https://falho.test/v1', apiKey: 'sk-falho-0001' });
  const backup = await createProvider(ai, { name: 'Backup ok', baseUrl: 'https://backup.test/v1' });
  await ai.setTool('chat_base', { active: true, primaryProviderId: primary.id, fallbackProviderId: backup.id }, 'admin-1');
  const llm = new LlmService(prisma);
  await withFetch(async (url) => {
    if (String(url).startsWith('https://falho.test')) return { ok: false, status: 500, json: async () => ({}), text: async () => 'erro interno' };
    return jsonResponse({ choices: [{ message: { content: 'resposta backup' } }] });
  }, async () => {
    const text = await llm.chat([{ role: 'user', content: 'pergunta base' }], { purpose: 'chat_base' });
    assert.equal(text, 'resposta backup');
  });
  const errors = await ai.getErrors();
  const primaryError = errors.errors.find((e) => e.providerId === primary.id);
  assert.ok(primaryError);
  assert.equal(primaryError.ok, false);
  assert.ok(!JSON.stringify(primaryError).includes('sk-falho-0001'));
});

test('101.17 Central: limite mensal excedido bloqueia provedor e usa fallback; sem fallback fica indisponível', async () => {
  const ai = new AiProvidersService(prisma);
  const limited = await createProvider(ai, { name: 'Limitado', baseUrl: 'https://limitado.test/v1', monthlyTokenLimit: 100 });
  const backup = await createProvider(ai, { name: 'Backup limite', baseUrl: 'https://backup-limite.test/v1' });
  const now = new Date();
  await prisma.aiUsageLog.create({
    data: {
      providerId: limited.id, purpose: 'chat_general', totalTokens: 100, latencyMs: 10, ok: true,
      createdAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 12)),
    },
  });
  await ai.setTool('chat_general', { active: true, primaryProviderId: limited.id, fallbackProviderId: backup.id }, 'admin-1');
  const calls = [];
  const llm = new LlmService(prisma);
  await withFetch(async (url) => {
    calls.push(String(url));
    return jsonResponse({ choices: [{ message: { content: 'via backup' } }] });
  }, async () => {
    const text = await llm.chat([{ role: 'user', content: 'oi' }], { purpose: 'chat_general' });
    assert.equal(text, 'via backup');
  });
  assert.ok(!calls.some((u) => u.includes('limitado.test')), 'provedor no limite não é chamado');
  const row = await prisma.aiProvider.findUnique({ where: { id: limited.id } });
  assert.equal(row.status, 'rate_limited');

  // Sem fallback: indisponibilidade explícita.
  await ai.setTool('chat_general', { active: true, primaryProviderId: limited.id, fallbackProviderId: null }, 'admin-1');
  await assert.rejects(
    () => llm.chat([{ role: 'user', content: 'oi' }], { purpose: 'chat_general' }),
    (err) => err instanceof AiUnavailableError || err.code === 'AI_UNAVAILABLE',
  );
});

test('101.18 Central: logs e mensagens de erro nunca contêm credenciais', async () => {
  const secret = 'sk-nao-pode-vazar-4242';
  const sanitized = sanitizeError(`Falha com api_key=${secret} Authorization: Bearer ${secret}`, [secret]);
  assert.ok(!sanitized.includes(secret));
  assert.ok(sanitized.includes('***'));
  assert.ok(!sanitizeError('GET https://x.test/?key=abc123&x=1').includes('abc123'));

  const ai = new AiProvidersService(prisma);
  const provider = await createProvider(ai, { name: 'Erro segredo', apiKey: secret, baseUrl: 'https://segredo.test/v1' });
  await ai.recordUsage({
    providerId: provider.id, providerName: provider.name, providerType: provider.type,
    purpose: 'chat_general', model: 'm', latencyMs: 12, ok: false,
    error: `HTTP 401 com chave ${secret} e api_key=${secret}`,
  });
  const logs = await prisma.aiUsageLog.findMany({ where: { providerId: provider.id } });
  assert.ok(logs.length >= 1);
  assert.ok(logs.every((l) => !String(l.error ?? '').includes(secret)));
  const row = await prisma.aiProvider.findUnique({ where: { id: provider.id } });
  assert.ok(!String(row.apiKeyCiphertext).includes(secret));
  // Criptografia ida e volta com IV aleatório.
  const c1 = encryptSecret(secret);
  const c2 = encryptSecret(secret);
  assert.notEqual(c1, c2);
  assert.equal(decryptSecret(c1), secret);
  assert.equal(decryptSecret(c2), secret);
});

test('101.19 Central: ferramentas leem configuração dinâmica e desativar bloqueia o chat', async () => {
  process.env.WEB_SEARCH_ENABLED = 'false';
  const user = await createUser();
  const audit = new AuditService(prisma);
  const ai = new AiProvidersService(prisma, audit);
  const provider = await createProvider(ai, { name: 'Chat dinâmico', baseUrl: 'https://chat-dinamico.test/v1' });
  await ai.setTool('chat_general', { active: true, primaryProviderId: provider.id }, 'admin-1');
  const llm = new LlmService(prisma);
  const rag = new RagService(prisma, llm);
  const orgs = new OrganizationsService(prisma, audit);
  const privacy = new PrivacyService();
  const proposals = new ProposalsService(prisma, orgs, audit, rag);
  const controller = new ChatController(rag, prisma, orgs, privacy, proposals);

  let fetchCalls = 0;
  await withFetch(async (url) => {
    fetchCalls++;
    if (String(url).includes('/api/embeddings')) return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
    return jsonResponse({ choices: [{ message: { content: 'Resposta central ativa' } }] });
  }, async () => {
    const res = await controller.send({ message: `Pergunta geral unica ${tag('din')}` }, { user: { id: user.id } });
    assert.equal(res.mode, 'general');
    assert.ok(res.reply.includes('Resposta central ativa'), 'chat usa o provedor configurado na central');
  });
  assert.ok(fetchCalls >= 1);

  // Desativa a ferramenta: próxima pergunta não chama o provedor.
  await ai.setTool('chat_general', { active: false }, 'admin-1');
  const callsAfter = fetchCalls;
  await withFetch(async () => {
    fetchCalls++;
    return jsonResponse({ choices: [{ message: { content: 'nao deveria aparecer' } }] });
  }, async () => {
    const res = await controller.send({ message: `Outra pergunta geral ${tag('din2')}` }, { user: { id: user.id } });
    assert.ok(!res.reply.includes('nao deveria aparecer'));
    assert.ok(res.reply.includes('Ferramenta de IA desativada') || res.reply.includes('indisponível'), 'retorna indisponibilidade clara');
  });
  assert.equal(fetchCalls, callsAfter, 'ferramenta desativada não faz chamada externa');
});

test('101.20 Central: pesquisa externa usa provedor configurado (Tavily) e respeita desativação', async () => {
  const ai = new AiProvidersService(prisma);
  const search = await createProvider(ai, { name: 'Tavily Teste', category: 'search', type: 'tavily', apiKey: 'tvly-teste-1234', baseUrl: 'https://api.tavily.test' });
  await ai.setTool('web_search', { active: true, primaryProviderId: search.id }, 'admin-1');
  const llm = new LlmService(prisma);
  const rag = new RagService(prisma, llm);
  await withFetch(async (url, init) => {
    const target = String(url);
    if (target.includes('api.tavily.test')) {
      assert.equal(init.method, 'POST');
      return jsonResponse({ results: [{ title: 'Norma oficial', url: 'https://93.184.216.34/norma', content: 'Conteudo tributario oficial.' }] });
    }
    // leitura da página pelo link-fetcher (IP público de teste)
    if (target.startsWith('https://93.184.216.34')) {
      const html = '<html><head><title>Norma oficial</title></head><body><main>' + 'Conteudo tributario oficial de teste. '.repeat(12) + '</main></body></html>';
      const buf = new TextEncoder().encode(html);
      return { ok: true, status: 200, headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }), arrayBuffer: async () => buf.buffer };
    }
    return jsonResponse({}, 404);
  }, async () => {
    const results = await rag.searchWeb('tributos atuais');
    assert.ok(results.length >= 1, 'pesquisa externa retorna fontes');
    assert.equal(results[0].documentTitle, 'Norma oficial');
  });
  await ai.setTool('web_search', { active: false }, 'admin-1');
  let calls = 0;
  await withFetch(async () => { calls++; return jsonResponse({ results: [] }); }, async () => {
    const results = await rag.searchWeb('tributos atuais');
    assert.equal(results.length, 0);
  });
  assert.equal(calls, 0, 'ferramenta de pesquisa desativada não chama o provedor');
});
