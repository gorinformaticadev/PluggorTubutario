import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AiProvidersService, AiUnavailableError, type RuntimeCandidate } from '../ai/ai-providers.service';
import { adapterForType, type AiAdapter } from '../ai/ai-adapters';
import { sanitizeError } from '../ai/credential-crypto';
import { WebSearchService, type WebSearchResult } from '../rag/web-search.service';

export type LlmProvider = 'ollama' | 'openai';

export interface LlmGenerateOptions {
  model?: string;
  timeoutMs?: number;
  retries?: number;
  provider?: LlmProvider;
  /** Propósito na central de IA (chat_base, chat_web, chat_general, fallback...). */
  purpose?: string;
  signal?: AbortSignal;
}

export type LlmContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface LlmChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  images?: string[];
}

/** Passa as mensagens para o Ollama, preservando o campo images quando presente. */
export function toOllamaMessages(messages: LlmChatMessage[]): any[] {
  return messages.map((m) => (m.images && m.images.length ? { ...m, images: m.images.map((v) => v.replace(/^data:[^,]*,/, '')) } : m));
}

/** Converte inteiro positivo/zero sem aceitar prefixo parcial (ex.: "2abc"). */
function parseStrictInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  name: string,
  logger: Logger,
): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) {
    logger.warn(`${name} inválido (${JSON.stringify(raw)}); usando valor padrão ${fallback}.`);
    return fallback;
  }
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < min) {
    logger.warn(`${name} fora do intervalo (${JSON.stringify(raw)}); usando valor padrão ${fallback}.`);
    return fallback;
  }
  return n;
}

@Injectable()
export class LlmService {
  private readonly logger = new Logger('LlmService');
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly maxConcurrency: number;
  private readonly maxQueue: number;
  private readonly embedTimeoutMs: number;
  private readonly configuredTimeoutMs: number | null;
  private readonly provider: LlmProvider;
  private readonly apiBaseUrl: string;
  private readonly apiKey: string;
  private readonly fastModel: string;
  private active = 0;
  private queue: Array<{ resolve: () => void; reject: (e: any) => void }> = [];
  private aiService: AiProvidersService | null = null;
  private readonly web = new WebSearchService();

  constructor(@Optional() private readonly prisma?: PrismaService) {
    this.baseUrl = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';
    this.defaultModel = process.env.OLLAMA_MODEL ?? 'qwen2.5:3b';
    this.maxConcurrency = parseStrictInt(process.env.LLM_MAX_CONCURRENCY, 2, 1, 'LLM_MAX_CONCURRENCY', this.logger);
    this.maxQueue = parseStrictInt(process.env.LLM_MAX_QUEUE, 10, 0, 'LLM_MAX_QUEUE', this.logger);
    this.embedTimeoutMs = parseStrictInt(process.env.LLM_EMBED_TIMEOUT_MS, 30000, 1, 'LLM_EMBED_TIMEOUT_MS', this.logger);
    const rawTimeout = process.env.LLM_TIMEOUT_MS;
    if (rawTimeout === undefined || rawTimeout === null || String(rawTimeout).trim() === '') {
      this.configuredTimeoutMs = null;
    } else {
      const trimmed = String(rawTimeout).trim();
      const n = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
      if (!Number.isSafeInteger(n) || n < 1) {
        this.logger.warn(`LLM_TIMEOUT_MS inválido (${JSON.stringify(rawTimeout)}); usando valor padrão.`);
        this.configuredTimeoutMs = null;
      } else {
        this.configuredTimeoutMs = n;
      }
    }
    const rawProvider = (process.env.LLM_PROVIDER ?? 'ollama').trim().toLowerCase();
    this.provider = rawProvider === 'openai' || rawProvider === 'openai-compatible' ? 'openai' : 'ollama';
    this.apiBaseUrl = (process.env.LLM_API_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, '');
    this.apiKey = process.env.LLM_API_KEY ?? process.env.OPENAI_API_KEY ?? '';
    this.fastModel = process.env.LLM_FAST_MODEL?.trim() || this.defaultModel;
  }

  private ai(): AiProvidersService | null {
    if (!this.prisma) return null;
    if (!this.aiService) {
      this.aiService = new AiProvidersService(this.prisma);
    }
    return this.aiService;
  }

  /** Informações não sensíveis do provedor ativo (para health/UI). */
  getProviderInfo(): { provider: LlmProvider; model: string; fastModel: string; apiConfigured: boolean; central: boolean } {
    return {
      provider: this.provider,
      model: this.provider === 'openai' ? (process.env.LLM_MODEL?.trim() || this.defaultModel) : this.defaultModel,
      fastModel: this.fastModel,
      apiConfigured: this.provider !== 'openai' || this.apiKey.length > 0,
      central: !!this.prisma,
    };
  }

  private async acquire(): Promise<void> {
    if (this.active < this.maxConcurrency) {
      this.active++;
      return;
    }
    if (this.queue.length >= this.maxQueue) {
      throw new Error('LLM queue full');
    }
    await new Promise<void>((resolve, reject) => {
      this.queue.push({ resolve, reject });
    });
    // slot transferred by release(); do not increment here
  }

  private release(): void {
    const next = this.queue.shift();
    if (next) {
      // transfer slot directly to next queued item; active unchanged
      next.resolve();
    } else {
      this.active = Math.max(0, this.active - 1);
    }
  }

  private resolveProvider(options: LlmGenerateOptions): LlmProvider {
    return options.provider ?? this.provider;
  }

  private resolveChatModel(options: LlmGenerateOptions): string {
    return options.model ?? (this.provider === 'openai' ? process.env.LLM_MODEL?.trim() || this.defaultModel : this.defaultModel);
  }

  // ---------------------------------------------------------------------------
  // Central de IA: execução com fallback, limites e registro de consumo
  // ---------------------------------------------------------------------------

  private adapterFor(candidate: RuntimeCandidate, purpose: string): AiAdapter {
    const adapter = adapterForType(candidate.provider.type);
    if (!adapter) throw new Error(`Sem adaptador para ${candidate.provider.type}.`);
    const needed = purpose === 'web_search' ? 'webSearch' : purpose === 'embeddings' ? 'embed' : 'chat';
    if (typeof (adapter as any)[needed] !== 'function') {
      throw new Error(`Adaptador ${candidate.provider.type} não suporta ${needed}.`);
    }
    return adapter;
  }

  private async centralChat(
    ai: AiProvidersService,
    candidates: RuntimeCandidate[],
    purpose: string,
    messages: LlmChatMessage[],
    options: LlmGenerateOptions,
  ): Promise<string> {
    const errors: string[] = [];
    for (const candidate of candidates) {
      const started = Date.now();
      const model = candidate.model ?? options.model ?? '';
      try {
        const adapter = this.adapterFor(candidate, purpose);
        const timeoutMs = Math.min(options.timeoutMs ?? candidate.provider.timeoutMs, candidate.provider.timeoutMs || 240000);
        await this.acquire();
        let result;
        try {
          result = await adapter.chat!(candidate.provider, messages, model, timeoutMs);
        } finally {
          this.release();
        }
        const text = String(result.text ?? '').trim();
        if (!text) throw new Error('Resposta vazia do provedor de IA.');
        await ai.recordUsage({
          providerId: candidate.provider.id,
          providerName: candidate.provider.name,
          providerType: candidate.provider.type,
          purpose,
          model,
          promptTokens: result.usage?.promptTokens ?? null,
          completionTokens: result.usage?.completionTokens ?? null,
          totalTokens: result.usage?.totalTokens ?? null,
          costUsd: result.usage?.costUsd ?? null,
          latencyMs: Date.now() - started,
          ok: true,
        });
        if (candidate.provider.id) {
          await this.prisma?.aiProvider.updateMany({
            where: { id: candidate.provider.id, status: { not: 'connected' } },
            data: { status: 'connected', lastError: null },
          }).catch(() => {});
        }
        return text;
      } catch (err) {
        const message = sanitizeError(err, [candidate.provider.apiKey]);
        errors.push(message);
        this.logger.warn(`IA (${purpose}) falhou em "${candidate.provider.name}": ${message}`);
        await ai.recordUsage({
          providerId: candidate.provider.id,
          providerName: candidate.provider.name,
          providerType: candidate.provider.type,
          purpose,
          model,
          latencyMs: Date.now() - started,
          ok: false,
          error: message,
        });
      }
    }
    const reason = errors[errors.length - 1] ? `: ${errors[errors.length - 1]}` : '';
    throw new AiUnavailableError(`Serviço de IA indisponível no momento${reason}`);
  }

  private async centralEmbed(
    ai: AiProvidersService,
    candidates: RuntimeCandidate[],
    text: string,
    model: string | undefined,
  ): Promise<number[] | null> {
    for (const candidate of candidates) {
      const started = Date.now();
      const chosen = model ?? candidate.model ?? '';
      if (!chosen) continue;
      try {
        const adapter = this.adapterFor(candidate, 'embeddings');
        await this.acquire();
        let vector: number[];
        try {
          vector = await adapter.embed!(candidate.provider, text.slice(0, 8000), chosen, Math.min(candidate.provider.timeoutMs || this.embedTimeoutMs, this.embedTimeoutMs));
        } finally {
          this.release();
        }
        if (!Array.isArray(vector) || vector.length === 0) throw new Error('Embedding vazio.');
        await ai.recordUsage({
          providerId: candidate.provider.id,
          providerName: candidate.provider.name,
          providerType: candidate.provider.type,
          purpose: 'embeddings',
          model: chosen,
          latencyMs: Date.now() - started,
          ok: true,
        });
        return vector;
      } catch (err) {
        const message = sanitizeError(err, [candidate.provider.apiKey]);
        this.logger.warn(`Embeddings falharam em "${candidate.provider.name}": ${message}`);
        await ai.recordUsage({
          providerId: candidate.provider.id,
          providerName: candidate.provider.name,
          providerType: candidate.provider.type,
          purpose: 'embeddings',
          model: chosen,
          latencyMs: Date.now() - started,
          ok: false,
          error: message,
        });
      }
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Geração, chat e streaming (central quando configurada; env como padrão)
  // ---------------------------------------------------------------------------

  async generate(prompt: string, options: LlmGenerateOptions = {}): Promise<string> {
    const ai = this.ai();
    if (ai) {
      const purpose = options.purpose ?? 'chat_general';
      const resolution = await ai.resolveTool(purpose);
      if (resolution.configured) {
        if (!resolution.active) throw new AiUnavailableError('Ferramenta de IA desativada.');
        if (resolution.candidates.length === 0) throw new AiUnavailableError('Nenhum provedor de IA disponível.');
        return this.centralChat(ai, resolution.candidates, purpose, [{ role: 'user', content: prompt }], options);
      }
    }
    const model = options.model ?? this.defaultModel;
    const timeoutMs = options.timeoutMs ?? this.configuredTimeoutMs ?? 60000;
    const retries = options.retries ?? 1;
    const provider = this.resolveProvider(options);
    let lastError: any;
    for (let attempt = 0; attempt <= retries; attempt++) {
      await this.acquire();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        let text = '';
        if (provider === 'openai') {
          const res = await fetch(`${this.apiBaseUrl}/chat/completions`, {
            method: 'POST',
            headers: this.openAiHeaders(),
            body: JSON.stringify({
              model: options.model ?? process.env.LLM_MODEL?.trim() ?? model,
              messages: [{ role: 'user', content: prompt }],
              temperature: 0.1,
              stream: false,
            }),
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
          const json: any = await res.json();
          text = String(json?.choices?.[0]?.message?.content ?? '');
          if (!text) throw new Error('Resposta inválida do provedor de IA.');
        } else {
          const res = await fetch(`${this.baseUrl}/api/generate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model, prompt, stream: false }),
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
          const json: any = await res.json();
          if (typeof json?.response !== 'string') throw new Error('Resposta inválida do Ollama.');
          text = json.response;
        }
        return text;
      } catch (err) {
        lastError = err;
        this.logger.warn(`Tentativa ${attempt + 1} falhou: ${sanitizeError(err)}`);
      } finally {
        clearTimeout(timer);
        this.release();
      }
      if (attempt < retries) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
    throw new Error(`Ollama indisponível: ${lastError instanceof Error ? lastError.message : 'erro'}`);
  }

  private openAiHeaders(): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    return headers;
  }

  async chat(messages: LlmChatMessage[], options: LlmGenerateOptions = {}): Promise<string> {
    const ai = this.ai();
    if (ai) {
      const purpose = options.purpose ?? 'chat_general';
      const resolution = await ai.resolveTool(purpose);
      if (resolution.configured) {
        if (!resolution.active) throw new AiUnavailableError('Ferramenta de IA desativada.');
        if (resolution.candidates.length === 0) throw new AiUnavailableError('Nenhum provedor de IA disponível.');
        return this.centralChat(ai, resolution.candidates, purpose, messages, options);
      }
    }
    const provider = this.resolveProvider(options);
    const timeoutMs = options.timeoutMs ?? this.configuredTimeoutMs ?? 240000;
    await this.acquire();
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (options.signal?.aborted) controller.abort();
    else options.signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      if (provider === 'openai') {
        const res = await fetch(`${this.apiBaseUrl}/chat/completions`, {
          method: 'POST',
          headers: this.openAiHeaders(),
          body: JSON.stringify({
            model: options.model ?? process.env.LLM_MODEL?.trim() ?? this.defaultModel,
            messages,
            temperature: 0.1,
            stream: false,
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
        const json: any = await res.json();
        return String(json?.choices?.[0]?.message?.content ?? '').trim();
      }
      const res = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.resolveChatModel(options), messages: toOllamaMessages(messages as any), stream: false, options: { temperature: 0.1 } }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
      const json: any = await res.json();
      return (json?.message?.content ?? json?.response ?? '').trim();
    } catch (err) {
      this.logger.warn(`Chat falhou: ${sanitizeError(err)}`);
      throw err;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      this.release();
    }
  }

  /**
   * Transmissão progressiva (streaming) de tokens.
   * Usa a central de IA quando configurada; senão Ollama NDJSON / OpenAI SSE do ambiente.
   */
  async *chatStream(messages: LlmChatMessage[], options: LlmGenerateOptions = {}): AsyncGenerator<string> {
    const ai = this.ai();
    if (ai) {
      const purpose = options.purpose ?? 'chat_general';
      const resolution = await ai.resolveTool(purpose);
      if (resolution.configured) {
        if (!resolution.active) throw new AiUnavailableError('Ferramenta de IA desativada.');
        if (resolution.candidates.length === 0) throw new AiUnavailableError('Nenhum provedor de IA disponível.');
        yield* this.centralChatStream(ai, resolution.candidates, purpose, messages, options);
        return;
      }
    }
    const provider = this.resolveProvider(options);
    const timeoutMs = options.timeoutMs ?? this.configuredTimeoutMs ?? 240000;
    await this.acquire();
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (options.signal?.aborted) controller.abort();
    else options.signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      if (provider === 'openai') {
        res = await fetch(`${this.apiBaseUrl}/chat/completions`, {
          method: 'POST',
          headers: this.openAiHeaders(),
          body: JSON.stringify({
            model: options.model ?? process.env.LLM_MODEL?.trim() ?? this.defaultModel,
            messages,
            temperature: 0.1,
            stream: true,
          }),
          signal: controller.signal,
        });
      } else {
        res = await fetch(`${this.baseUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: this.resolveChatModel(options), messages: toOllamaMessages(messages as any), stream: true, options: { temperature: 0.1 } }),
          signal: controller.signal,
        });
      }
    } catch (err) {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      this.release();
      throw err;
    }
    try {
      if (!res.ok) throw new Error(provider === 'openai' ? `LLM HTTP ${res.status}` : `Ollama HTTP ${res.status}`);
      const body: any = (res as any).body;
      if (!body || typeof body.getReader !== 'function') {
        const json: any = await res.json();
        const content =
          provider === 'openai'
            ? String(json?.choices?.[0]?.message?.content ?? '')
            : String(json?.message?.content ?? json?.response ?? '');
        if (content) yield content;
        return;
      }
      const reader = body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        if (provider === 'openai') {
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
              // ignora linha incompleta
            }
          }
        } else {
          let nl: number;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (!line) continue;
            try {
              const json = JSON.parse(line);
              const token = json?.message?.content ?? json?.response;
              if (typeof token === 'string' && token) yield token;
            } catch {
              // ignora linha incompleta
            }
          }
        }
      }
      if (buffer.trim()) {
        try {
          const json = JSON.parse(buffer.trim());
          const token = provider === 'openai'
            ? json?.choices?.[0]?.delta?.content
            : json?.message?.content ?? json?.response;
          if (typeof token === 'string' && token) yield token;
        } catch {
          // resto incompleto
        }
      }
    } catch (err) {
      this.logger.warn(`Chat stream falhou: ${sanitizeError(err)}`);
      throw err;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      this.release();
    }
  }

  private async *centralChatStream(
    ai: AiProvidersService,
    candidates: RuntimeCandidate[],
    purpose: string,
    messages: LlmChatMessage[],
    options: LlmGenerateOptions,
  ): AsyncGenerator<string> {
    const errors: string[] = [];
    for (const candidate of candidates) {
      const started = Date.now();
      const model = candidate.model ?? options.model ?? '';
      let emitted = false;
      await this.acquire();
      try {
        const adapter = this.adapterFor(candidate, purpose);
        const timeoutMs = Math.min(options.timeoutMs ?? candidate.provider.timeoutMs, candidate.provider.timeoutMs || 240000);
        for await (const token of adapter.chatStream!(candidate.provider, messages, model, timeoutMs, options.signal)) {
          emitted = true;
          yield token;
        }
        await ai.recordUsage({
          providerId: candidate.provider.id,
          providerName: candidate.provider.name,
          providerType: candidate.provider.type,
          purpose,
          model,
          latencyMs: Date.now() - started,
          ok: true,
        });
        return;
      } catch (err) {
        if (options.signal?.aborted) throw err;
        const message = sanitizeError(err, [candidate.provider.apiKey]);
        errors.push(message);
        this.logger.warn(`IA stream (${purpose}) falhou em "${candidate.provider.name}": ${message}`);
        await ai.recordUsage({
          providerId: candidate.provider.id,
          providerName: candidate.provider.name,
          providerType: candidate.provider.type,
          purpose,
          model,
          latencyMs: Date.now() - started,
          ok: false,
          error: message,
        });
        if (emitted) throw new AiUnavailableError(`Falha durante a transmissão do provedor de IA: ${message}`);
      } finally {
        this.release();
      }
    }
    const reason = errors[errors.length - 1] ? `: ${errors[errors.length - 1]}` : '';
    throw new AiUnavailableError(`Serviço de IA indisponível no momento${reason}`);
  }

  async isAvailable(): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      if (this.provider === 'openai') {
        const res = await fetch(`${this.apiBaseUrl}/models`, {
          method: 'GET',
          headers: this.openAiHeaders(),
          signal: controller.signal,
        });
        clearTimeout(timer);
        return res.ok;
      }
      const res = await fetch(`${this.baseUrl}/api/tags`, { method: 'GET', signal: controller.signal });
      clearTimeout(timer);
      return res.ok;
    } catch {
      clearTimeout(timer);
      return false;
    }
  }

  /** Modelo de embeddings efetivo (central quando configurada; senão env). */
  async resolveEmbeddingModel(): Promise<string | null> {
    const ai = this.ai();
    if (ai) {
      const resolution = await ai.resolveTool('embeddings');
      if (resolution.configured) {
        if (!resolution.active) return null;
        const first = resolution.candidates.find((c) => !!c.model);
        return first?.model ?? null;
      }
    }
    return process.env.OLLAMA_EMBED_MODEL?.trim() || null;
  }

  async embed(text: string, model?: string): Promise<number[] | null> {
    const ai = this.ai();
    if (ai) {
      const resolution = await ai.resolveTool('embeddings');
      if (resolution.configured) {
        if (!resolution.active) return null;
        if (resolution.candidates.length === 0) return null;
        return this.centralEmbed(ai, resolution.candidates, text, model);
      }
    }
    const m = model ?? process.env.OLLAMA_EMBED_MODEL;
    if (!m) return null;
    const useOpenAi = this.provider === 'openai' && process.env.LLM_EMBED_PROVIDER === 'openai';
    await this.acquire();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.embedTimeoutMs);
    try {
      if (useOpenAi) {
        const res = await fetch(`${this.apiBaseUrl}/embeddings`, {
          method: 'POST',
          headers: this.openAiHeaders(),
          body: JSON.stringify({ model: m, input: text.slice(0, 8000) }),
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) return null;
        const json: any = await res.json();
        return Array.isArray(json?.data?.[0]?.embedding) ? json.data[0].embedding : null;
      }
      const res = await fetch(`${this.baseUrl}/api/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: m, prompt: text.slice(0, 4000) }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const json: any = await res.json();
      return Array.isArray(json?.embedding) ? json.embedding : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      this.release();
    }
  }

  // ---------------------------------------------------------------------------
  // Pesquisa externa (central quando configurada; senão env/SearXNG)
  // ---------------------------------------------------------------------------

  async webSearchEnabled(): Promise<boolean> {
    const ai = this.ai();
    if (ai) {
      const resolution = await ai.resolveTool('web_search');
      if (resolution.configured) {
        return resolution.active && resolution.candidates.length > 0;
      }
    }
    return this.web.enabled();
  }

  async searchWeb(query: string): Promise<WebSearchResult[]> {
    const ai = this.ai();
    if (ai) {
      const resolution = await ai.resolveTool('web_search');
      if (resolution.configured) {
        if (!resolution.active) return [];
        const errors: string[] = [];
        for (const candidate of resolution.candidates) {
          const started = Date.now();
          const maxResults = this.web.maxResults();
          try {
            const adapter = this.adapterFor(candidate, 'web_search');
            const discovered = await adapter.webSearch!(candidate.provider, query, maxResults, candidate.provider.timeoutMs || 15000);
            const enriched = await this.web.enrichDiscovered(discovered, maxResults);
            await ai.recordUsage({
              providerId: candidate.provider.id,
              providerName: candidate.provider.name,
              providerType: candidate.provider.type,
              purpose: 'web_search',
              model: null,
              latencyMs: Date.now() - started,
              ok: true,
            });
            return enriched;
          } catch (err) {
            const message = sanitizeError(err, [candidate.provider.apiKey]);
            errors.push(message);
            this.logger.warn(`Pesquisa externa falhou em "${candidate.provider.name}": ${message}`);
            await ai.recordUsage({
              providerId: candidate.provider.id,
              providerName: candidate.provider.name,
              providerType: candidate.provider.type,
              purpose: 'web_search',
              model: null,
              latencyMs: Date.now() - started,
              ok: false,
              error: message,
            });
          }
        }
        return [];
      }
    }
    return this.web.search(query);
  }
}
