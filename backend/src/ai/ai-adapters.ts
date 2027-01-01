import type { LlmChatMessage } from '../llm/llm.service';
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import * as http from 'http';
import * as https from 'https';
import { Readable } from 'stream';

export type AiCategory = 'llm' | 'embeddings' | 'search' | 'extraction' | 'reranking';
export type AiProviderType =
  | 'ollama'
  | 'openai_compatible'
  | 'openrouter'
  | 'gemini'
  | 'tavily'
  | 'brave'
  | 'exa';

export type AiProviderStatus =
  | 'unknown'
  | 'connected'
  | 'disconnected'
  | 'invalid_credentials'
  | 'rate_limited'
  | 'unavailable'
  | 'disabled';

export interface RuntimeProvider {
  id: string;
  name: string;
  category: string;
  type: AiProviderType;
  baseUrl: string | null;
  apiKey: string;
  timeoutMs: number;
  config: Record<string, any>;
}

export interface DiscoveredSearchItem {
  title: string;
  url: string;
  snippet: string;
  source: string;
}

export interface AiTestResult {
  ok: boolean;
  status: AiProviderStatus;
  latencyMs: number;
  message?: string;
  models?: { name: string; kind: 'chat' | 'embedding' }[];
  sample?: string;
}

export interface ChatCompletionResult {
  text: string;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number; costUsd?: number };
}

export interface AiAdapter {
  type: AiProviderType;
  categories: AiCategory[];
  defaultBaseUrl: string | null;
  test(provider: RuntimeProvider, opts?: { model?: string | null }): Promise<AiTestResult>;
  listModels?(provider: RuntimeProvider): Promise<{ name: string; kind: 'chat' | 'embedding' }[]>;
  chat?(provider: RuntimeProvider, messages: LlmChatMessage[], model: string, timeoutMs: number): Promise<ChatCompletionResult>;
  chatStream?(provider: RuntimeProvider, messages: LlmChatMessage[], model: string, timeoutMs: number, signal?: AbortSignal): AsyncGenerator<string>;
  embed?(provider: RuntimeProvider, text: string, model: string, timeoutMs: number): Promise<number[]>;
  webSearch?(provider: RuntimeProvider, query: string, maxResults: number, timeoutMs: number): Promise<DiscoveredSearchItem[]>;
}

const USER_AGENT = 'TributAI/1.0 (central de IA)';

function apiBase(provider: RuntimeProvider, fallback: string): string {
  const raw = (provider.baseUrl || fallback).trim();
  return raw.replace(/\/+$/, '');
}

function statusFromHttp(status: number): AiProviderStatus {
  if (status === 401 || status === 403) return 'invalid_credentials';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'unavailable';
  if (status === 404) return 'unavailable';
  return 'disconnected';
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'TimeoutError') return 'Tempo esgotado na conexão com o provedor.';
    const cause = (err as any)?.cause?.code;
    return cause ? `${err.message} (${cause})` : err.message;
  }
  return String(err ?? 'erro');
}

async function readErrorSnippet(res: Response): Promise<string> {
  try {
    const text = await res.text();
    return text.slice(0, 200);
  } catch {
    return '';
  }
}

function normalizeModelKind(name: string): 'chat' | 'embedding' {
  return /embed|embedding|bge|nomic/i.test(name) ? 'embedding' : 'chat';
}

function hostOnly(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

function isPrivateIpv4(value: string): boolean {
  const parts = value.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b, c] = parts;
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 192 && b === 31 && c === 196) ||
    (a === 192 && b === 52 && c === 193) ||
    (a === 192 && b === 175 && c === 48) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

function isPrivateIp(value: string): boolean {
  const normalized = hostOnly(value).toLowerCase();
  if (isIP(normalized) === 4) return isPrivateIpv4(normalized);
  if (isIP(normalized) !== 6) return true;
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice('::ffff:'.length);
    if (mapped.includes(':') && isIP(mapped) === 6) return isPrivateIp(mapped);
    return isIP(mapped) === 4 ? isPrivateIpv4(mapped) : true;
  }
  return (
    normalized === '::' ||
    normalized === '::1' ||
    /^f[cd]/.test(normalized) ||
    /^fe[89ab]/.test(normalized) ||
    /^ff/.test(normalized) ||
    /^2001:(?:0|2|10|20):/i.test(normalized) ||
    /^2002:/i.test(normalized) ||
    /^2620:4f:8000:/i.test(normalized) ||
    /^3fff:/i.test(normalized) ||
    normalized.startsWith('2001:db8:') ||
    !/^2[0-9a-f]{3}:/.test(normalized)
  );
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostOnly(hostname).toLowerCase();
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || (isIP(host) === 4 && host.startsWith('127.'));
}

export function validateProviderBaseUrl(raw: string, type: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Endpoint (base URL) inválido.');
  }
  if (url.protocol !== 'https:' && !(type === 'ollama' && url.protocol === 'http:' && isLoopbackHost(url.hostname))) {
    throw new Error('Provedores externos devem usar HTTPS; HTTP é permitido somente para Ollama local.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('Endpoint não pode conter credenciais, query string ou fragmento.');
  }
  const hostname = hostOnly(url.hostname);
  if (isIP(hostname) && isPrivateIp(hostname) && !(type === 'ollama' && isLoopbackHost(hostname))) {
    throw new Error('Endpoint aponta para uma rede privada ou reservada.');
  }
  if (isLoopbackHost(hostname) && type !== 'ollama') {
    throw new Error('Somente o provedor Ollama pode usar um endpoint local.');
  }
  return url;
}

async function resolveProviderRequest(raw: string, provider: RuntimeProvider): Promise<{ url: URL; address: string; family: number } | null> {
  const adapter = adapterForType(provider.type);
  const configuredBase = validateProviderBaseUrl(
    provider.baseUrl || adapter?.defaultBaseUrl || '',
    provider.type,
  );
  let requestUrl: URL;
  try {
    requestUrl = new URL(raw);
  } catch {
    throw new Error('URL de requisição do provedor inválida.');
  }
  const basePath = configuredBase.pathname.replace(/\/+$/, '');
  if (
    requestUrl.origin !== configuredBase.origin ||
    (basePath && requestUrl.pathname !== basePath && !requestUrl.pathname.startsWith(`${basePath}/`))
  ) {
    throw new Error('A requisição tentou sair do endpoint configurado do provedor.');
  }

  const hostname = hostOnly(configuredBase.hostname);
  const localOllama = provider.type === 'ollama' && isLoopbackHost(hostname);
  if (localOllama) return { url: requestUrl, address: hostname, family: isIP(hostname) || 4 };
  if (isIP(hostname)) {
    if (isPrivateIp(hostname)) throw new Error('Endpoint aponta para uma rede privada ou reservada.');
    return { url: requestUrl, address: hostname, family: isIP(hostname) };
  }
  if (process.env.NODE_TEST_CONTEXT) return null;
  let addresses: { address: string; family: number }[];
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error('Não foi possível resolver o host do provedor.');
  }
  if (addresses.length === 0 || addresses.some(({ address }) => isPrivateIp(address))) {
    throw new Error('O host do provedor resolve para uma rede privada ou reservada.');
  }
  return { url: requestUrl, ...addresses[0] };
}

export async function assertProviderRequestUrl(raw: string, provider: RuntimeProvider): Promise<void> {
  await resolveProviderRequest(raw, provider);
}

function fetchPinned(
  endpoint: { url: URL; address: string; family: number },
  init: RequestInit,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const transport = endpoint.url.protocol === 'https:' ? https : http;
    const headers = new Headers(init.headers);
    const requestHeaders: Record<string, string> = {};
    headers.forEach((value, name) => { requestHeaders[name] = value; });
    const request = transport.request(endpoint.url, {
      method: init.method ?? 'GET',
      headers: requestHeaders,
      lookup: (_hostname, options, callback) => {
        if (typeof options === 'object' && options.all) {
          callback(null, [{ address: endpoint.address, family: endpoint.family }]);
        } else {
          callback(null, endpoint.address, endpoint.family);
        }
      },
    }, (incoming) => {
      const status = incoming.statusCode ?? 502;
      if (status >= 300 && status < 400) {
        incoming.destroy();
        request.destroy();
        reject(new Error('Redirecionamento de provedor bloqueado.'));
        return;
      }
      const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (Array.isArray(value)) value.forEach((entry) => responseHeaders.append(name, entry));
        else if (value !== undefined) responseHeaders.append(name, value);
      }
      resolve(new Response(Readable.toWeb(incoming) as ReadableStream<Uint8Array>, {
        status,
        statusText: incoming.statusMessage,
        headers: responseHeaders,
      }));
    });
    const signal = init.signal;
    const abort = () => request.destroy(new DOMException('The operation was aborted.', 'AbortError'));
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    request.once('close', () => signal?.removeEventListener('abort', abort));
    request.once('error', (err) => reject(err));
    if (typeof init.body === 'string' || init.body instanceof Uint8Array) request.write(init.body);
    else if (init.body != null) {
      request.destroy(new Error('Corpo de requisição do provedor não suportado.'));
      return;
    }
    request.end();
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  provider: RuntimeProvider,
  signal?: AbortSignal,
): Promise<Response> {
  const endpoint = await resolveProviderRequest(url, provider);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', abort, { once: true });
  try {
    const request = { ...init, redirect: 'error' as RequestRedirect, signal: controller.signal };
    if (process.env.NODE_TEST_CONTEXT || !endpoint) return await fetch(url, request);
    return await fetchPinned(endpoint, request);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function jsonHeaders(provider: RuntimeProvider): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
  return headers;
}

function openAiExtraHeaders(provider: RuntimeProvider): Record<string, string> {
  const headers: Record<string, string> = {};
  if (provider.type === 'openrouter') {
    headers['HTTP-Referer'] = String(provider.config?.referer ?? 'https://tributai.local');
    headers['X-Title'] = String(provider.config?.title ?? 'TributAI');
  }
  return headers;
}

function parseOpenAiUsage(json: any): ChatCompletionResult['usage'] {
  const u = json?.usage;
  if (!u || typeof u !== 'object') return undefined;
  const promptTokens = Number.isFinite(u.prompt_tokens) ? Number(u.prompt_tokens) : undefined;
  const completionTokens = Number.isFinite(u.completion_tokens) ? Number(u.completion_tokens) : undefined;
  const totalTokens = Number.isFinite(u.total_tokens)
    ? Number(u.total_tokens)
    : promptTokens !== undefined && completionTokens !== undefined
      ? promptTokens + completionTokens
      : undefined;
  // Custo só é informado quando o próprio provedor devolve (ex.: OpenRouter).
  const costUsd = Number.isFinite(u.cost) ? Number(u.cost) : Number.isFinite(u.total_cost) ? Number(u.total_cost) : undefined;
  if (promptTokens === undefined && completionTokens === undefined && totalTokens === undefined && costUsd === undefined) {
    return undefined;
  }
  return { promptTokens, completionTokens, totalTokens, costUsd };
}

// ---------------------------------------------------------------------------
// Ollama (LLM + embeddings)
// ---------------------------------------------------------------------------

const ollamaAdapter: AiAdapter = {
  type: 'ollama',
  categories: ['llm', 'embeddings'],
  defaultBaseUrl: 'http://127.0.0.1:11434',

  async listModels(provider) {
    const base = apiBase(provider, 'http://127.0.0.1:11434');
    const res = await fetchWithTimeout(`${base}/api/tags`, { method: 'GET', headers: { 'User-Agent': USER_AGENT } }, provider.timeoutMs || 10000, provider);
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
    const json: any = await res.json();
    const items = Array.isArray(json?.models) ? json.models : [];
    return items
      .map((m: any) => String(m?.name ?? m?.model ?? '').trim())
      .filter(Boolean)
      .map((name: string) => ({ name, kind: normalizeModelKind(name) as 'chat' | 'embedding' }));
  },

  async test(provider, opts) {
    const started = Date.now();
    const base = apiBase(provider, 'http://127.0.0.1:11434');
    try {
      const res = await fetchWithTimeout(`${base}/api/tags`, { method: 'GET', headers: { 'User-Agent': USER_AGENT } }, provider.timeoutMs || 10000, provider);
      if (!res.ok) {
        return { ok: false, status: statusFromHttp(res.status), latencyMs: Date.now() - started, message: `Ollama HTTP ${res.status}` };
      }
      const json: any = await res.json();
      const models = (Array.isArray(json?.models) ? json.models : [])
        .map((m: any) => String(m?.name ?? m?.model ?? '').trim())
        .filter(Boolean)
        .map((name: string) => ({ name, kind: normalizeModelKind(name) as 'chat' | 'embedding' }));
      if (models.length === 0) {
        return { ok: false, status: 'unavailable', latencyMs: Date.now() - started, message: 'Ollama acessível, mas sem modelos instalados.', models };
      }
      const chatModel = opts?.model || models.find((m: any) => m.kind === 'chat')?.name || models[0].name;
      if (provider.category === 'embeddings') {
        const embedModel = opts?.model || models.find((m: any) => m.kind === 'embedding')?.name || chatModel;
        const embRes = await fetchWithTimeout(
          `${base}/api/embeddings`,
          { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT }, body: JSON.stringify({ model: embedModel, prompt: 'teste' }) },
          provider.timeoutMs || 15000,
          provider,
        );
        if (!embRes.ok) {
          return { ok: false, status: statusFromHttp(embRes.status), latencyMs: Date.now() - started, message: `Ollama embeddings HTTP ${embRes.status}`, models };
        }
        const embJson: any = await embRes.json();
        const ok = Array.isArray(embJson?.embedding) && embJson.embedding.length > 0;
        return { ok, status: ok ? 'connected' : 'unavailable', latencyMs: Date.now() - started, message: ok ? undefined : 'Resposta de embeddings inválida.', models };
      }
      const chatRes = await fetchWithTimeout(
        `${base}/api/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
          body: JSON.stringify({ model: chatModel, messages: [{ role: 'user', content: 'Responda apenas: OK' }], stream: false, options: { num_predict: 8, temperature: 0 } }),
        },
        provider.timeoutMs || 20000,
        provider,
      );
      if (!chatRes.ok) {
        return { ok: false, status: statusFromHttp(chatRes.status), latencyMs: Date.now() - started, message: `Ollama HTTP ${chatRes.status}`, models };
      }
      const chatJson: any = await chatRes.json();
      const sample = String(chatJson?.message?.content ?? chatJson?.response ?? '').trim();
      return { ok: true, status: 'connected', latencyMs: Date.now() - started, models, sample: sample.slice(0, 80) };
    } catch (err) {
      return { ok: false, status: 'unavailable', latencyMs: Date.now() - started, message: errorMessage(err) };
    }
  },

  async chat(provider, messages, model, timeoutMs) {
    const base = apiBase(provider, 'http://127.0.0.1:11434');
    const normalized = messages.map((m: any) =>
      m?.images && Array.isArray(m.images) && m.images.length
        ? { ...m, images: m.images.map((v: string) => String(v).replace(/^data:[^,]*,/, '')) }
        : m,
    );
    const res = await fetchWithTimeout(
      `${base}/api/chat`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT }, body: JSON.stringify({ model, messages: normalized, stream: false, options: { temperature: 0.1 } }) },
      timeoutMs,
      provider,
    );
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
    const json: any = await res.json();
    const text = String(json?.message?.content ?? json?.response ?? '').trim();
    const promptTokens = Number.isFinite(json?.prompt_eval_count) ? Number(json.prompt_eval_count) : undefined;
    const completionTokens = Number.isFinite(json?.eval_count) ? Number(json.eval_count) : undefined;
    const usage = promptTokens !== undefined || completionTokens !== undefined
      ? { promptTokens, completionTokens, totalTokens: (promptTokens ?? 0) + (completionTokens ?? 0) }
      : undefined;
    return { text, usage };
  },

  async *chatStream(provider, messages, model, timeoutMs, signal) {
    const base = apiBase(provider, 'http://127.0.0.1:11434');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const abort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener('abort', abort, { once: true });
    try {
      const normalized = messages.map((m: any) =>
        m?.images && Array.isArray(m.images) && m.images.length
          ? { ...m, images: m.images.map((v: string) => String(v).replace(/^data:[^,]*,/, '')) }
          : m,
      );
      const url = `${base}/api/chat`;
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
        body: JSON.stringify({ model, messages: normalized, stream: true, options: { temperature: 0.1 } }),
      }, timeoutMs, provider, controller.signal);
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
      const body: any = (res as any).body;
      if (!body || typeof body.getReader !== 'function') {
        const json: any = await res.json();
        const content = String(json?.message?.content ?? json?.response ?? '').trim();
        if (content) yield content;
        return;
      }
      yield* parseNdjson(body, (json) => json?.message?.content ?? json?.response);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  },

  async embed(provider, text, model, timeoutMs) {
    const base = apiBase(provider, 'http://127.0.0.1:11434');
    const res = await fetchWithTimeout(
      `${base}/api/embeddings`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT }, body: JSON.stringify({ model, prompt: text }) },
      timeoutMs,
      provider,
    );
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
    const json: any = await res.json();
    return Array.isArray(json?.embedding) ? json.embedding : [];
  },
};

// ---------------------------------------------------------------------------
// OpenAI-compatible (OpenAI, OpenRouter, gateway compatível e Gemini OpenAI-compat)
// ---------------------------------------------------------------------------

function openAiAdapter(type: 'openai_compatible' | 'openrouter' | 'gemini', defaultBase: string): AiAdapter {
  return {
    type,
    categories: ['llm', 'embeddings'],
    defaultBaseUrl: defaultBase,

    async listModels(provider) {
      const base = apiBase(provider, defaultBase);
      const res = await fetchWithTimeout(`${base}/models`, { method: 'GET', headers: { ...jsonHeaders(provider), ...openAiExtraHeaders(provider) } }, provider.timeoutMs || 10000, provider);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: any = await res.json();
      const items = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
      return items
        .map((m: any) => String(m?.id ?? m?.name ?? '').replace(/^models\//, '').trim())
        .filter(Boolean)
        .map((name: string) => ({ name, kind: normalizeModelKind(name) as 'chat' | 'embedding' }));
    },

    async test(provider, opts) {
      const started = Date.now();
      const base = apiBase(provider, defaultBase);
      if (!provider.apiKey) {
        return { ok: false, status: 'invalid_credentials', latencyMs: 0, message: 'Informe a API Key do provedor.' };
      }
      try {
        const res = await fetchWithTimeout(`${base}/models`, { method: 'GET', headers: { ...jsonHeaders(provider), ...openAiExtraHeaders(provider) } }, provider.timeoutMs || 10000, provider);
        if (!res.ok) {
          const snippet = await readErrorSnippet(res);
          return { ok: false, status: statusFromHttp(res.status), latencyMs: Date.now() - started, message: `HTTP ${res.status}${snippet ? `: ${snippet}` : ''}` };
        }
        const json: any = await res.json();
        const models = (Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [])
          .map((m: any) => String(m?.id ?? m?.name ?? '').replace(/^models\//, '').trim())
          .filter(Boolean)
          .slice(0, 200)
          .map((name: string) => ({ name, kind: normalizeModelKind(name) as 'chat' | 'embedding' }));
        if (provider.category === 'embeddings') {
          const embedModel = opts?.model || provider.config?.embedModel || models.find((m: any) => m.kind === 'embedding')?.name;
          if (!embedModel) {
            return { ok: true, status: 'connected', latencyMs: Date.now() - started, models, message: 'Autenticação válida. Informe o modelo de embeddings manualmente.' };
          }
          const embRes = await fetchWithTimeout(
            `${base}/embeddings`,
            { method: 'POST', headers: { ...jsonHeaders(provider), ...openAiExtraHeaders(provider) }, body: JSON.stringify({ model: embedModel, input: 'teste' }) },
            provider.timeoutMs || 15000,
            provider,
          );
          if (!embRes.ok) {
            const snippet = await readErrorSnippet(embRes);
            return { ok: false, status: statusFromHttp(embRes.status), latencyMs: Date.now() - started, message: `HTTP ${embRes.status}${snippet ? `: ${snippet}` : ''}`, models };
          }
          const embJson: any = await embRes.json();
          const ok = Array.isArray(embJson?.data?.[0]?.embedding) && embJson.data[0].embedding.length > 0;
          return { ok, status: ok ? 'connected' : 'unavailable', latencyMs: Date.now() - started, models, message: ok ? undefined : 'Resposta de embeddings inválida.' };
        }
        const chatModel = opts?.model || provider.config?.chatModel || models.find((m: any) => m.kind === 'chat')?.name;
        if (!chatModel) {
          return { ok: true, status: 'connected', latencyMs: Date.now() - started, models, message: 'Autenticação válida. Cadastre um modelo de chat manualmente.' };
        }
        const chatRes = await fetchWithTimeout(
          `${base}/chat/completions`,
          {
            method: 'POST',
            headers: { ...jsonHeaders(provider), ...openAiExtraHeaders(provider) },
            body: JSON.stringify({ model: chatModel, messages: [{ role: 'user', content: 'Responda apenas: OK' }], temperature: 0, max_tokens: 8, stream: false }),
          },
          provider.timeoutMs || 20000,
          provider,
        );
        if (!chatRes.ok) {
          const snippet = await readErrorSnippet(chatRes);
          return { ok: false, status: statusFromHttp(chatRes.status), latencyMs: Date.now() - started, message: `HTTP ${chatRes.status}${snippet ? `: ${snippet}` : ''}`, models };
        }
        const chatJson: any = await chatRes.json();
        const sample = String(chatJson?.choices?.[0]?.message?.content ?? '').trim();
        return { ok: true, status: 'connected', latencyMs: Date.now() - started, models, sample: sample.slice(0, 80) };
      } catch (err) {
        const message = errorMessage(err);
        const status = /401|403/.test(message) ? 'invalid_credentials' : /429/.test(message) ? 'rate_limited' : 'unavailable';
        return { ok: false, status, latencyMs: Date.now() - started, message };
      }
    },

    async chat(provider, messages, model, timeoutMs) {
      const base = apiBase(provider, defaultBase);
      const normalized = (messages as any[]).map((m) => {
        if (m?.images && Array.isArray(m.images) && m.images.length) {
          const parts: any[] = [];
          if (m.content) parts.push({ type: 'text', text: String(m.content) });
          for (const img of m.images) parts.push({ type: 'image_url', image_url: { url: String(img) } });
          return { role: m.role, content: parts };
        }
        return m;
      });
      const res = await fetchWithTimeout(
        `${base}/chat/completions`,
        { method: 'POST', headers: { ...jsonHeaders(provider), ...openAiExtraHeaders(provider) }, body: JSON.stringify({ model, messages: normalized, temperature: 0.1, stream: false }) },
        timeoutMs,
        provider,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: any = await res.json();
      return { text: String(json?.choices?.[0]?.message?.content ?? '').trim(), usage: parseOpenAiUsage(json) };
    },

    async *chatStream(provider, messages, model, timeoutMs, signal) {
      const base = apiBase(provider, defaultBase);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const abort = () => controller.abort();
      if (signal?.aborted) controller.abort();
      else signal?.addEventListener('abort', abort, { once: true });
      try {
        const normalized = (messages as any[]).map((m) => {
          if (m?.images && Array.isArray(m.images) && m.images.length) {
            const parts: any[] = [];
            if (m.content) parts.push({ type: 'text', text: String(m.content) });
            for (const img of m.images) parts.push({ type: 'image_url', image_url: { url: String(img) } });
            return { role: m.role, content: parts };
          }
          return m;
        });
        const url = `${base}/chat/completions`;
        const res = await fetchWithTimeout(url, {
          method: 'POST',
          headers: { ...jsonHeaders(provider), ...openAiExtraHeaders(provider) },
          body: JSON.stringify({ model, messages: normalized, temperature: 0.1, stream: true, stream_options: { include_usage: true } }),
        }, timeoutMs, provider, controller.signal);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body: any = (res as any).body;
        if (!body || typeof body.getReader !== 'function') {
          const json: any = await res.json();
          const content = String(json?.choices?.[0]?.message?.content ?? '').trim();
          if (content) yield content;
          return;
        }
        yield* parseSse(body);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      }
    },

    async embed(provider, text, model, timeoutMs) {
      const base = apiBase(provider, defaultBase);
      const res = await fetchWithTimeout(
        `${base}/embeddings`,
        { method: 'POST', headers: { ...jsonHeaders(provider), ...openAiExtraHeaders(provider) }, body: JSON.stringify({ model, input: text }) },
        timeoutMs,
        provider,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: any = await res.json();
      return Array.isArray(json?.data?.[0]?.embedding) ? json.data[0].embedding : [];
    },
  };
}

async function* parseNdjson(body: any, pick: (json: any) => unknown): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      try {
        const token = pick(JSON.parse(line));
        if (typeof token === 'string' && token) yield token;
      } catch {
        // linha incompleta
      }
    }
  }
  if (buffer.trim()) {
    try {
      const token = pick(JSON.parse(buffer.trim()));
      if (typeof token === 'string' && token) yield token;
    } catch {
      // resto incompleto
    }
  }
}

async function* parseSse(body: any): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const json = JSON.parse(payload);
        const delta = json?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta) yield delta;
      } catch {
        // linha incompleta
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Pesquisa externa: Tavily, Brave, Exa
// ---------------------------------------------------------------------------

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

const tavilyAdapter: AiAdapter = {
  type: 'tavily',
  categories: ['search'],
  defaultBaseUrl: 'https://api.tavily.com',

  async webSearch(provider, query, maxResults, timeoutMs) {
    const base = apiBase(provider, 'https://api.tavily.com');
    const res = await fetchWithTimeout(
      `${base}/search`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
        body: JSON.stringify({ api_key: provider.apiKey, query, max_results: maxResults, search_depth: 'basic' }),
      },
      timeoutMs,
      provider,
    );
    if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
    const data: any = await res.json();
    const items = Array.isArray(data?.results) ? data.results : [];
    return items
      .map((it: any) => ({
        title: String(it?.title ?? '').trim(),
        url: String(it?.url ?? '').trim(),
        snippet: String(it?.content ?? '').trim(),
        source: 'Tavily',
      }))
      .filter((it: any) => it.title && isHttpUrl(it.url));
  },

  async test(provider) {
    const started = Date.now();
    if (!provider.apiKey) return { ok: false, status: 'invalid_credentials', latencyMs: 0, message: 'Informe a API Key do Tavily.' };
    try {
      const items = await this.webSearch!(provider, 'tributacao', 1, provider.timeoutMs || 12000);
      return { ok: true, status: 'connected', latencyMs: Date.now() - started, sample: items[0]?.title ?? 'consulta ok' };
    } catch (err) {
      const message = errorMessage(err);
      return { ok: false, status: /HTTP (401|403)/.test(message) ? 'invalid_credentials' : /HTTP 429/.test(message) ? 'rate_limited' : 'unavailable', latencyMs: Date.now() - started, message };
    }
  },
};

const braveAdapter: AiAdapter = {
  type: 'brave',
  categories: ['search'],
  defaultBaseUrl: 'https://api.search.brave.com',

  async webSearch(provider, query, maxResults, timeoutMs) {
    const base = apiBase(provider, 'https://api.search.brave.com');
    const url = `${base}/res/v1/web/search?q=${encodeURIComponent(query)}&count=${Math.max(1, Math.min(8, maxResults))}&country=br&search_lang=pt`;
    const res = await fetchWithTimeout(
      url,
      { method: 'GET', headers: { Accept: 'application/json', 'User-Agent': USER_AGENT, 'X-Subscription-Token': provider.apiKey } },
      timeoutMs,
      provider,
    );
    if (!res.ok) throw new Error(`Brave HTTP ${res.status}`);
    const data: any = await res.json();
    const items = Array.isArray(data?.web?.results) ? data.web.results : [];
    return items
      .map((it: any) => ({
        title: String(it?.title ?? '').trim(),
        url: String(it?.url ?? '').trim(),
        snippet: String(it?.description ?? '').trim(),
        source: 'Brave Search',
      }))
      .filter((it: any) => it.title && isHttpUrl(it.url));
  },

  async test(provider) {
    const started = Date.now();
    if (!provider.apiKey) return { ok: false, status: 'invalid_credentials', latencyMs: 0, message: 'Informe a API Key do Brave Search.' };
    try {
      const items = await this.webSearch!(provider, 'tributacao', 1, provider.timeoutMs || 12000);
      return { ok: true, status: 'connected', latencyMs: Date.now() - started, sample: items[0]?.title ?? 'consulta ok' };
    } catch (err) {
      const message = errorMessage(err);
      return { ok: false, status: /HTTP (401|403)/.test(message) ? 'invalid_credentials' : /HTTP 429/.test(message) ? 'rate_limited' : 'unavailable', latencyMs: Date.now() - started, message };
    }
  },
};

const exaAdapter: AiAdapter = {
  type: 'exa',
  categories: ['search'],
  defaultBaseUrl: 'https://api.exa.ai',

  async webSearch(provider, query, maxResults, timeoutMs) {
    const base = apiBase(provider, 'https://api.exa.ai');
    const res = await fetchWithTimeout(
      `${base}/search`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT, 'x-api-key': provider.apiKey },
        body: JSON.stringify({ query, numResults: Math.max(1, Math.min(8, maxResults)), contents: { text: { maxCharacters: 1200 } } }),
      },
      timeoutMs,
      provider,
    );
    if (!res.ok) throw new Error(`Exa HTTP ${res.status}`);
    const data: any = await res.json();
    const items = Array.isArray(data?.results) ? data.results : [];
    return items
      .map((it: any) => ({
        title: String(it?.title ?? '').trim(),
        url: String(it?.url ?? '').trim(),
        snippet: String(it?.text ?? it?.highlights?.[0] ?? '').trim(),
        source: 'Exa',
      }))
      .filter((it: any) => it.title && isHttpUrl(it.url));
  },

  async test(provider) {
    const started = Date.now();
    if (!provider.apiKey) return { ok: false, status: 'invalid_credentials', latencyMs: 0, message: 'Informe a API Key do Exa.' };
    try {
      const items = await this.webSearch!(provider, 'tributacao', 1, provider.timeoutMs || 12000);
      return { ok: true, status: 'connected', latencyMs: Date.now() - started, sample: items[0]?.title ?? 'consulta ok' };
    } catch (err) {
      const message = errorMessage(err);
      return { ok: false, status: /HTTP (401|403)/.test(message) ? 'invalid_credentials' : /HTTP 429/.test(message) ? 'rate_limited' : 'unavailable', latencyMs: Date.now() - started, message };
    }
  },
};

export const AI_ADAPTERS: Record<AiProviderType, AiAdapter> = {
  ollama: ollamaAdapter,
  openai_compatible: openAiAdapter('openai_compatible', 'https://api.openai.com/v1'),
  openrouter: openAiAdapter('openrouter', 'https://openrouter.ai/api/v1'),
  gemini: openAiAdapter('gemini', 'https://generativelanguage.googleapis.com/v1beta/openai'),
  tavily: tavilyAdapter,
  brave: braveAdapter,
  exa: exaAdapter,
};

export const AI_PROVIDER_TYPES = Object.keys(AI_ADAPTERS) as AiProviderType[];
export const AI_CATEGORIES: AiCategory[] = ['llm', 'embeddings', 'search', 'extraction', 'reranking'];

export function adapterForType(type: string): AiAdapter | null {
  return (AI_ADAPTERS as Record<string, AiAdapter | undefined>)[type] ?? null;
}

export function adapterSupports(type: string, category: string): boolean {
  const adapter = adapterForType(type);
  return !!adapter && adapter.categories.includes(category as AiCategory);
}
