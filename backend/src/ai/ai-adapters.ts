import type { LlmChatMessage } from '../llm/llm.service';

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
  chatStream?(provider: RuntimeProvider, messages: LlmChatMessage[], model: string, timeoutMs: number): AsyncGenerator<string>;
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

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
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
    const res = await fetchWithTimeout(`${base}/api/tags`, { method: 'GET', headers: { 'User-Agent': USER_AGENT } }, provider.timeoutMs || 10000);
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
      const res = await fetchWithTimeout(`${base}/api/tags`, { method: 'GET', headers: { 'User-Agent': USER_AGENT } }, provider.timeoutMs || 10000);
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

  async *chatStream(provider, messages, model, timeoutMs) {
    const base = apiBase(provider, 'http://127.0.0.1:11434');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const normalized = messages.map((m: any) =>
        m?.images && Array.isArray(m.images) && m.images.length
          ? { ...m, images: m.images.map((v: string) => String(v).replace(/^data:[^,]*,/, '')) }
          : m,
      );
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
        body: JSON.stringify({ model, messages: normalized, stream: true, options: { temperature: 0.1 } }),
        signal: controller.signal,
      });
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
    }
  },

  async embed(provider, text, model, timeoutMs) {
    const base = apiBase(provider, 'http://127.0.0.1:11434');
    const res = await fetchWithTimeout(
      `${base}/api/embeddings`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT }, body: JSON.stringify({ model, prompt: text }) },
      timeoutMs,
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
      const res = await fetchWithTimeout(`${base}/models`, { method: 'GET', headers: { ...jsonHeaders(provider), ...openAiExtraHeaders(provider) } }, provider.timeoutMs || 10000);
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
        const res = await fetchWithTimeout(`${base}/models`, { method: 'GET', headers: { ...jsonHeaders(provider), ...openAiExtraHeaders(provider) } }, provider.timeoutMs || 10000);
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
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json: any = await res.json();
      return { text: String(json?.choices?.[0]?.message?.content ?? '').trim(), usage: parseOpenAiUsage(json) };
    },

    async *chatStream(provider, messages, model, timeoutMs) {
      const base = apiBase(provider, defaultBase);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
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
        const res = await fetch(`${base}/chat/completions`, {
          method: 'POST',
          headers: { ...jsonHeaders(provider), ...openAiExtraHeaders(provider) },
          body: JSON.stringify({ model, messages: normalized, temperature: 0.1, stream: true, stream_options: { include_usage: true } }),
          signal: controller.signal,
        });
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
      }
    },

    async embed(provider, text, model, timeoutMs) {
      const base = apiBase(provider, defaultBase);
      const res = await fetchWithTimeout(
        `${base}/embeddings`,
        { method: 'POST', headers: { ...jsonHeaders(provider), ...openAiExtraHeaders(provider) }, body: JSON.stringify({ model, input: text }) },
        timeoutMs,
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
