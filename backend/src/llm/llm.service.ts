import { Injectable, Logger } from '@nestjs/common';

export interface LlmGenerateOptions {
  model?: string;
  timeoutMs?: number;
  retries?: number;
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

  async generate(prompt: string, options: LlmGenerateOptions = {}): Promise<string> {
    const model = options.model ?? this.defaultModel;
    const timeoutMs = options.timeoutMs ?? this.configuredTimeoutMs ?? 60000;
    const retries = options.retries ?? 1;
    let lastError: any;
    for (let attempt = 0; attempt <= retries; attempt++) {
      await this.acquire();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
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
        return json.response;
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

  async chat(messages: LlmChatMessage[], options: LlmGenerateOptions = {}): Promise<string> {
    const model = options.model ?? this.defaultModel;
    const timeoutMs = options.timeoutMs ?? this.configuredTimeoutMs ?? 240000;
    await this.acquire();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, stream: false, options: { temperature: 0.1 } }),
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

  async isAvailable(): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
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
    await this.acquire();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.embedTimeoutMs);
    try {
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
