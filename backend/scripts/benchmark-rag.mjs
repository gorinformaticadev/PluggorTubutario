/**
 * Benchmark real do RAG: algoritmo anterior (varredura completa com cache de 60s)
 * versus algoritmo novo (FTS5 + cache semântico + candidatos limitados).
 *
 * Uso: node --expose-gc scripts/benchmark-rag.mjs
 * Saída: JSON em relatorios/tributai/10.1-benchmark-rag.json e resumo no stdout.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { PrismaClient } from '../node_modules/@prisma/client/index.js';
import { RagService } from '../dist/rag/rag.service.js';
import { expandQueryTerms } from '../dist/rag/query-expansion.js';

const BACKEND = path.resolve('.');
const SIZES = (process.env.BENCH_SIZES ?? '100,1000,5000,10000').split(',').map((s) => Number(s.trim())).filter((n) => n > 0);
const QUERIES = Number(process.env.BENCH_QUERIES ?? 15);
const TOP_K = 2;
const EMBED_MODEL = 'bench-embed';
const EMBED_DIM = 32;
const CHUNKS_PER_DOC = 50;

process.env.OLLAMA_EMBED_MODEL = EMBED_MODEL;

// ---------------------------------------------------------------------------
// Utilidades determinísticas
// ---------------------------------------------------------------------------

const BASE_WORDS = [
  'nota', 'fiscal', 'tributo', 'imposto', 'prazo', 'certificado', 'empresa', 'cliente',
  'produto', 'estoque', 'relatorio', 'emissao', 'cancelamento', 'pagamento', 'boleto',
  'simples', 'nacional', 'reforma', 'ibs', 'cbs', 'ncm', 'cst', 'cfop', 'icms', 'pis', 'cofins',
];

function prng(seed) {
  let x = (seed + 0x9e3779b9) >>> 0;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 0xffffffff;
  };
}

function embedVector(seed) {
  const rand = prng(seed);
  const vec = new Array(EMBED_DIM);
  let norm = 0;
  for (let i = 0; i < EMBED_DIM; i++) {
    vec[i] = rand() * 2 - 1;
    norm += vec[i] * vec[i];
  }
  const inv = 1 / Math.sqrt(norm || 1);
  return vec.map((v) => Number((v * inv).toFixed(5)));
}

function chunkContent(i) {
  const rand = prng(i * 7919 + 11);
  const words = [];
  for (let w = 0; w < 70; w++) {
    words.push(BASE_WORDS[Math.floor(rand() * BASE_WORDS.length)]);
  }
  // Tokens únicos para consultas lexicais determinísticas.
  words.push(`assunto${i % 9973}`);
  words.push(`tema${i % 4999}`);
  words.push(`registro${i}`);
  return words.join(' ');
}

function chunkTitle(i) {
  return `Manual ${Math.floor(i / CHUNKS_PER_DOC) + 1}`;
}

// ---------------------------------------------------------------------------
// Algoritmo ANTERIOR (cópia fiel do RagService antes da Etapa 10.1)
// ---------------------------------------------------------------------------

const STOPWORDS = new Set([
  'a', 'o', 'as', 'os', 'um', 'uma', 'uns', 'umas', 'de', 'da', 'do', 'das', 'dos', 'e', 'ou',
  'em', 'no', 'na', 'nos', 'nas', 'por', 'para', 'pra', 'com', 'sem', 'sobre', 'entre', 'ate',
  'que', 'qual', 'quais', 'quando', 'onde', 'como', 'porque', 'pois', 'se', 'ao', 'aos', 'a',
  'sua', 'seu', 'suas', 'seus', 'meu', 'minha', 'me', 'te', 'ele', 'ela', 'eles', 'elas',
  'isso', 'isto', 'aquilo', 'este', 'esta', 'esse', 'essa', 'estes', 'estas', 'esses', 'essas',
  'ja', 'nao', 'mais', 'muito', 'pouco', 'bem', 'tambem', 'so', 'apenas', 'tem', 'ter', 'sao',
  'foi', 'ser', 'estar', 'esta', 'estao', 'preciso', 'quero', 'pode', 'posso', 'favor', 'oi',
  'ola', 'bom', 'dia', 'tarde', 'noite', 'obrigado', 'obrigada', 'fazer', 'feito', 'ha',
]);
const stripAccents = (value) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const normalize = (value) => stripAccents(String(value).toLowerCase()).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
function stem(token) {
  if (/\d/.test(token) || token.length <= 3) return token;
  if (token.endsWith('coes')) return `${token.slice(0, -4)}cao`;
  if (token.endsWith('soes')) return `${token.slice(0, -4)}sao`;
  if (token.endsWith('oes')) return `${token.slice(0, -3)}ao`;
  if (token.endsWith('ais')) return `${token.slice(0, -3)}al`;
  if (token.endsWith('eis')) return `${token.slice(0, -3)}el`;
  if (token.endsWith('ois')) return `${token.slice(0, -3)}ol`;
  if (token.endsWith('ns')) return `${token.slice(0, -2)}m`;
  if (token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}
function tokenize(value, removeStopwords = true) {
  const out = [];
  for (const raw of normalize(value).split(' ')) {
    if (!raw) continue;
    const hasDigit = /\d/.test(raw);
    if (raw.length < (hasDigit ? 2 : 3)) continue;
    if (removeStopwords && STOPWORDS.has(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}
function cosine(a, b) {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i];
  }
  const den = Math.sqrt(na) * Math.sqrt(nb);
  return den === 0 ? 0 : dot / den;
}

class LegacyEngine {
  constructor(prisma) {
    this.prisma = prisma;
    this.indexCache = new Map();
    this.version = 0;
  }

  async getIndex(scopeKey = 'global') {
    const cached = this.indexCache.get(scopeKey);
    if (cached && cached.version === this.version && Date.now() - cached.builtAt < 60_000) {
      return cached;
    }
    const allChunks = await this.prisma.chunk.findMany({
      where: { document: { status: 'ready', orgId: null } },
      include: { document: { select: { title: true, source: true, type: true, orgId: true } } },
    });
    const entries = [];
    const postings = new Map();
    const titlePostings = new Map();
    let totalTokens = 0;
    for (const c of allChunks) {
      const tokens = tokenize(c.content);
      const counts = new Map();
      for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
      const heading = c.content.match(/^##\s+(.+)/)?.[1] ?? '';
      const titleTokens = new Set([...tokenize(c.document.title, false), ...tokenize(heading, false)]);
      let embedding = null;
      try {
        const parsed = c.embedding ? JSON.parse(c.embedding) : null;
        if (Array.isArray(parsed) && parsed.length > 0) embedding = parsed;
      } catch { embedding = null; }
      const idx = entries.length;
      entries.push({
        chunkId: c.id, content: c.content, documentTitle: c.document.title,
        source: c.document.source, documentType: c.document.type, tokenCount: tokens.length,
        counts, titleTokens, normalizedContent: normalize(c.content), embedding,
        embeddingModel: c.embeddingModel ?? null, hasEmbedding: embedding !== null,
      });
      totalTokens += tokens.length;
      for (const term of counts.keys()) {
        const list = postings.get(term);
        if (list) list.push(idx); else postings.set(term, [idx]);
      }
      for (const term of titleTokens) {
        const list = titlePostings.get(term);
        if (list) list.push(idx); else titlePostings.set(term, [idx]);
      }
    }
    const index = { version: this.version, builtAt: Date.now(), entries, postings, titlePostings, avgLen: entries.length ? totalTokens / entries.length : 1 };
    this.indexCache.set(scopeKey, index);
    return index;
  }

  async search(query, topK, embedFn) {
    const qTerms = Array.from(new Set(tokenize(query)));
    if (qTerms.length === 0) return [];
    const normalizedQuery = normalize(query);
    const expansionTerms = expandQueryTerms(normalizedQuery, qTerms);
    const index = await this.getIndex('global');
    if (index.entries.length === 0) return [];
    const n = index.entries.length;
    const dfOf = (term) => {
      const set = new Set();
      for (const i of index.postings.get(term) ?? []) set.add(i);
      for (const i of index.titlePostings.get(term) ?? []) set.add(i);
      return set.size;
    };
    const idfOf = (term) => { const d = dfOf(term); return Math.log(1 + (n - d + 0.5) / (d + 0.5)); };
    const candidateSet = new Set();
    for (const term of qTerms) {
      for (const i of index.postings.get(term) ?? []) candidateSet.add(i);
      for (const i of index.titlePostings.get(term) ?? []) candidateSet.add(i);
    }
    for (const term of expansionTerms) {
      for (const i of index.postings.get(term) ?? []) candidateSet.add(i);
      for (const i of index.titlePostings.get(term) ?? []) candidateSet.add(i);
    }
    const missingCode = qTerms.some((t) => /\d/.test(t) && t.length >= 3 && t.length <= 5 && dfOf(t) === 0);
    if (missingCode && qTerms.length <= 3) return [];
    const qEmb = embedFn ? await embedFn(query) : null;
    const semanticHits = new Map();
    if (qEmb) {
      for (let i = 0; i < index.entries.length; i++) {
        const e = index.entries[i];
        if (!e.hasEmbedding || !e.embedding) continue;
        if (e.embeddingModel && e.embeddingModel !== EMBED_MODEL) continue;
        const sim = cosine(qEmb, e.embedding);
        if (sim >= 0.55) { semanticHits.set(i, sim); candidateSet.add(i); }
      }
    }
    if (candidateSet.size === 0) return [];
    const termWeights = new Map();
    for (const t of qTerms) termWeights.set(t, 1);
    for (const t of expansionTerms) termWeights.set(t, 0.45);
    const allTerms = Array.from(termWeights.keys());
    const sumIdf = qTerms.reduce((sum, t) => sum + idfOf(t), 0) || 1;
    const k1 = 1.2, b = 0.75;
    const scored = [];
    for (const idx of candidateSet) {
      const e = index.entries[idx];
      let raw = 0, origMatched = 0, expMatched = 0;
      for (const term of allTerms) {
        const weight = termWeights.get(term) ?? 1;
        const tf = e.counts.get(term) ?? 0;
        const inTitle = e.titleTokens.has(term);
        if (tf === 0 && !inTitle) continue;
        if (weight === 1) origMatched++; else expMatched++;
        const idf = idfOf(term);
        if (tf > 0) raw += weight * idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * e.tokenCount) / index.avgLen)));
        if (inTitle) raw += weight * idf * 0.9;
      }
      if (origMatched === 0 && expMatched === 0) continue;
      const coverage = origMatched / qTerms.length;
      if (origMatched > 0 && coverage < 0.34 && qTerms.length > 2 && origMatched + expMatched < 3) continue;
      if (normalizedQuery.length >= 5 && e.normalizedContent.includes(normalizedQuery)) raw += sumIdf * 0.5;
      const semantic = semanticHits.get(idx) ?? 0;
      if (semantic > 0) raw += semantic * sumIdf * 0.6;
      raw *= 0.35 + 0.65 * Math.max(coverage, expMatched > 0 ? 0.4 : 0);
      scored.push({ idx, raw });
    }
    if (scored.length === 0) return [];
    scored.sort((x, y) => y.raw - x.raw);
    return scored.slice(0, topK).map((s) => ({ chunkId: index.entries[s.idx].chunkId }));
  }
}

// ---------------------------------------------------------------------------
// Preparo do banco
// ---------------------------------------------------------------------------

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function stats(values) {
  return {
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    avg: Number((values.reduce((a, b) => a + b, 0) / (values.length || 1)).toFixed(2)),
  };
}

async function setupDb(n, dir, label) {
  const dbPath = path.join(dir, `${label}-${n}.db`);
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    cwd: BACKEND,
    env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
    stdio: 'ignore',
  });
  let queryCount = 0;
  const prisma = new PrismaClient({
    datasources: { db: { url: `file:${dbPath}` } },
    log: [{ emit: 'event', level: 'query' }],
  });
  prisma.$on('query', () => { queryCount++; });
  await prisma.$connect();

  const docCount = Math.ceil(n / CHUNKS_PER_DOC);
  for (let d = 0; d < docCount; d++) {
    await prisma.document.create({
      data: { title: `Manual ${d + 1}`, content: 'Documento de benchmark', status: 'ready' },
    });
  }
  const docs = await prisma.document.findMany({ select: { id: true }, orderBy: { createdAt: 'asc' } });
  const batchSize = 200;
  for (let start = 0; start < n; start += batchSize) {
    const rows = [];
    for (let i = start; i < Math.min(n, start + batchSize); i++) {
      const vector = embedVector(i);
      rows.push({
        documentId: docs[Math.floor(i / CHUNKS_PER_DOC)].id,
        content: chunkContent(i),
        embedding: JSON.stringify(vector),
        embeddingModel: EMBED_MODEL,
        embeddingDim: EMBED_DIM,
        position: i % CHUNKS_PER_DOC,
      });
    }
    await prisma.chunk.createMany({ data: rows });
  }
  const ftsCount = await prisma.$queryRawUnsafe('SELECT COUNT(*) AS c FROM "ChunkFts"');
  const fts = Number(ftsCount[0].c);
  if (fts !== n) {
    throw new Error(`FTS5 dessincronizado: ${fts} de ${n} chunks indexados.`);
  }
  return { prisma, getQueryCount: () => queryCount, resetQueryCount: () => { queryCount = 0; } };
}

function effectiveQueries(n) {
  // O algoritmo anterior é O(N^2) em bases grandes; limita consultas por tamanho para manter o benchmark viável.
  if (n >= 10000) return Math.min(QUERIES, 4);
  if (n >= 5000) return Math.min(QUERIES, 6);
  return QUERIES;
}

function makeQueries(n) {
  const queries = [];
  const total = effectiveQueries(n);
  for (let q = 0; q < total; q++) {
    const target = (q * 97 + 13) % n;
    const words = chunkContent(target).split(' ').slice(0, 3).join(' ');
    const text = `${words} benchquery${q}`;
    queries.push({ text, target });
  }
  return queries;
}

function makeEmbedFn(queries) {
  const map = new Map(queries.map((q) => [q.text, embedVector(q.target)]));
  return async (text) => map.get(text) ?? embedVector(text.length * 131);
}

function heapMb() {
  if (global.gc) global.gc();
  const m = process.memoryUsage();
  return { heapUsedMb: Number((m.heapUsed / 1048576).toFixed(2)), rssMb: Number((m.rss / 1048576).toFixed(2)) };
}

// ---------------------------------------------------------------------------
// Execução por tamanho
// ---------------------------------------------------------------------------

const results = [];
const dir = mkdtempSync(path.join(tmpdir(), 'tributai-bench-'));

try {
  for (const n of SIZES) {
    const queries = makeQueries(n);
    const embedFn = makeEmbedFn(queries);

    // ----- Anterior -----
    const legacy = await setupDb(n, dir, 'legacy');
    try {
      if (global.gc) global.gc();
      const legacyBefore = heapMb();
      const legacyEngine = new LegacyEngine(legacy.prisma);
      // Cold: primeira busca inclui carregar/tokenizar todos os chunks.
      legacy.resetQueryCount();
      const coldStart = performance.now();
      await legacyEngine.search(queries[0].text, TOP_K, embedFn);
      const coldMs = Number((performance.now() - coldStart).toFixed(2));
      const coldQueries = legacy.getQueryCount();
      const legacyAfterIndex = heapMb();
      // Warm: demais consultas distintas com o índice em cache (TTL 60s).
      legacy.resetQueryCount();
      const warmTimes = [];
      for (let q = 1; q < queries.length; q++) {
        const t0 = performance.now();
        await legacyEngine.search(queries[q].text, TOP_K, embedFn);
        warmTimes.push(Number((performance.now() - t0).toFixed(2)));
      }
      const warmQueries = legacy.getQueryCount();
      const legacyWarmStats = stats(warmTimes);
      legacyEngine.indexCache.clear();
      results.push({
        size: n,
        engine: 'anterior',
        coldMs,
        coldDbQueries: coldQueries,
        warmMs: legacyWarmStats,
        warmDbQueriesAvg: Number((warmQueries / Math.max(1, queries.length - 1)).toFixed(2)),
        coldDbQueriesLabel: coldQueries,
        memoryBeforeMb: legacyBefore.heapUsedMb,
        memoryAfterIndexMb: legacyAfterIndex.heapUsedMb,
        memoryDeltaMb: Number((legacyAfterIndex.heapUsedMb - legacyBefore.heapUsedMb).toFixed(2)),
      });
    } finally {
      await legacy.prisma.$disconnect();
    }

    // ----- Nova -----
    const modern = await setupDb(n, dir, 'novo');
    try {
      if (global.gc) global.gc();
      const modernBefore = heapMb();
      const fakeLlm = {
        embed: embedFn,
        chat: async () => 'ok',
        chatStream: async function* () { yield 'ok'; },
      };
      const rag = new RagService(modern.prisma, fakeLlm);
      modern.resetQueryCount();
      const coldStart = performance.now();
      await rag.search(queries[0].text, TOP_K, []);
      const coldMs = Number((performance.now() - coldStart).toFixed(2));
      const coldQueries = modern.getQueryCount();
      const modernAfterIndex = heapMb();
      modern.resetQueryCount();
      const warmTimes = [];
      for (let q = 1; q < queries.length; q++) {
        const t0 = performance.now();
        await rag.search(queries[q].text, TOP_K, []);
        warmTimes.push(Number((performance.now() - t0).toFixed(2)));
      }
      const warmQueries = modern.getQueryCount();
      const metrics = rag.getMetrics();
      const last = metrics.recent.at(-1);
      results.push({
        size: n,
        engine: 'novo',
        coldMs,
        coldDbQueries: coldQueries,
        warmMs: stats(warmTimes),
        warmDbQueriesAvg: Number((warmQueries / Math.max(1, queries.length - 1)).toFixed(2)),
        memoryBeforeMb: modernBefore.heapUsedMb,
        memoryAfterIndexMb: modernAfterIndex.heapUsedMb,
        memoryDeltaMb: Number((modernAfterIndex.heapUsedMb - modernBefore.heapUsedMb).toFixed(2)),
        lexicalSource: last?.lexicalSource ?? 'fts',
        sampleMetric: last ? {
          expansionMs: last.expansionMs,
          lexicalMs: last.lexicalMs,
          semanticMs: last.semanticMs,
          scoringMs: last.scoringMs,
          totalMs: last.totalMs,
          candidates: last.candidates,
        } : null,
      });
    } finally {
      await modern.prisma.$disconnect();
    }
    const prev = results.find((r) => r.size === n && r.engine === 'anterior');
    const now = results.find((r) => r.size === n && r.engine === 'novo');
    console.log(`N=${n} | anterior cold=${prev.coldMs}ms p50=${prev.warmMs.p50}ms p95=${prev.warmMs.p95}ms RAM=${prev.memoryDeltaMb}MB | novo cold=${now.coldMs}ms p50=${now.warmMs.p50}ms p95=${now.warmMs.p95}ms p99=${now.warmMs.p99}ms RAM=${now.memoryDeltaMb}MB queries/q=${now.warmDbQueriesAvg}`);
  }
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}

const report = {
  generatedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    topK: TOP_K,
    queriesPerSize: Object.fromEntries(SIZES.map((n) => [n, effectiveQueries(n)])),
    embeddingModel: EMBED_MODEL,
    embeddingDim: EMBED_DIM,
    sizes: SIZES,
  },
  results,
};
const outDir = path.resolve(BACKEND, '..', 'relatorios', 'tributai');
mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, '10.1-benchmark-rag.json');
writeFileSync(outFile, JSON.stringify(report, null, 2));
console.log(`JSON salvo em ${outFile}`);
