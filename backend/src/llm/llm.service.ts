import { Injectable, Logger } from '@nestjs/common';

export interface LlmGenerateOptions {
  model?: string;
  timeoutMs?: number;
  retries?: number;
}

@Injectable()
export class LlmService {
  private readonly logger = new Logger('LlmService');
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly maxConcurrency: number;
  private active = 0;
  private queue: Array<() => void> = [];

  constructor() {
    this.baseUrl = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';
    this.defaultModel = process.env.OLLAMA_MODEL ?? 'qwen2.5:3b';
    this.maxConcurrency = Number.parseInt(process.env.LLM_MAX_CONCURRENCY ?? '2', 10) || 2;
  }

  private async acquire(): Promise<void> {
    if (this.active < this.maxConcurrency) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active++;
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next();
  }

  async generate(prompt: string, options: LlmGenerateOptions = {}): Promise<string> {
    const model = options.model ?? this.defaultModel;
    const timeoutMs = options.timeoutMs ?? Number.parseInt(process.env.LLM_TIMEOUT_MS ?? '60000', 10);
    const retries = options.retries ?? 1;
    let lastError: any;
    for (let attempt = 0; attempt <= retries; attempt++) {
      await this.acquire();
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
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
        this.logger.warn(`Tentativa ${attempt + 1} falhou: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        this.release();
      }
      if (attempt < retries) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
    throw new Error(`Ollama indisponível: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
  }

  async isAvailable(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/api/tags`, { method: 'GET' });
      return res.ok;
    } catch {
      return false;
    }
  }

  async embed(text: string, model?: string): Promise<number[] | null> {
    const m = model ?? process.env.OLLAMA_EMBED_MODEL;
    if (!m) return null;
    try {
      const res = await fetch(`${this.baseUrl}/api/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: m, prompt: text }),
      });
      if (!res.ok) return null;
      const json: any = await res.json();
      return Array.isArray(json?.embedding) ? json.embedding : null;
    } catch {
      return null;
    }
  }
}
