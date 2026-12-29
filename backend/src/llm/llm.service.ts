import { Injectable, Logger } from '@nestjs/common';

export type LlmProvider = 'ollama' | 'openai';

export interface LlmGenerateOptions {
  model?: string;
  timeoutMs?: number;
  retries?: number;
  provider?: LlmProvider;
}

export interface LlmChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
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

  constructor() {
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

  /** Informações não sensíveis do provedor ativo (para health/UI). */
  getProviderInfo(): { provider: LlmProvider; model: string; fastModel: string; apiConfigured: boolean } {
    return {
      provider: this.provider,
      model: this.provider === 'openai' ? (process.env.LLM_MODEL?.trim() || this.defaultModel) : this.defaultModel,
      fastModel: this.fastModel,
      apiConfigured: this.provider !== 'openai' || this.apiKey.length > 0,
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

  async generate(prompt: string, options: LlmGenerateOptions = {}): Promise<string> {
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
        this.logger.warn(`Tentativa ${attempt + 1} falhou: ${err instanceof Error ? err.message : 'erro'}`);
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
    const provider = this.resolveProvider(options);
    const timeoutMs = options.timeoutMs ?? this.configuredTimeoutMs ?? 240000;
    await this.acquire();
    const controller = new AbortController();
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
        body: JSON.stringify({ model: this.resolveChatModel(options), messages, stream: false, options: { temperature: 0.1 } }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
      const json: any = await res.json();
      return (json?.message?.content ?? json?.response ?? '').trim();
    } catch (err) {
      this.logger.warn(`Chat falhou: ${err instanceof Error ? err.message : 'erro'}`);
      throw err;
    } finally {
      clearTimeout(timer);
      this.release();
    }
  }

  /**
   * Transmissão progressiva (streaming) de tokens.
   * Suporta Ollama (/api/chat NDJSON) e provedores compatíveis com OpenAI (SSE).
   */
  async *chatStream(messages: LlmChatMessage[], options: LlmGenerateOptions = {}): AsyncGenerator<string> {
    const provider = this.resolveProvider(options);
    const timeoutMs = options.timeoutMs ?? this.configuredTimeoutMs ?? 240000;
    await this.acquire();
    const controller = new AbortController();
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
          body: JSON.stringify({ model: this.resolveChatModel(options), messages, stream: true, options: { temperature: 0.1 } }),
          signal: controller.signal,
        });
      }
    } catch (err) {
      clearTimeout(timer);
      this.release();
      throw err;
    }
    try {
      if (!res.ok) throw new Error(provider === 'openai' ? `LLM HTTP ${res.status}` : `Ollama HTTP ${res.status}`);
      const body: any = (res as any).body;
      if (!body || typeof body.getReader !== 'function') {
        // Compatibilidade com respostas JSON simples (sem stream).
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
      this.logger.warn(`Chat stream falhou: ${err instanceof Error ? err.message : 'erro'}`);
      throw err;
    } finally {
      clearTimeout(timer);
      this.release();
    }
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

  async embed(text: string, model?: string): Promise<number[] | null> {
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
}
