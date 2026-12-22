import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

const CHUNK_SIZE = 800;
const CHUNK_OVERLAP = 120;
const TOP_K = 5;

function cosine(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

@Injectable()
export class RagService {
  private readonly logger = new Logger('RagService');

  constructor(private readonly prisma: PrismaService) {}

  private ollamaUrl(): string {
    return process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';
  }

  private ollamaModel(): string {
    return process.env.OLLAMA_MODEL ?? 'qwen2.5:1.5b';
  }

  /** Gera embedding de um texto via Ollama. */
  async embed(text: string): Promise<number[] | null> {
    try {
      const res = await fetch(`${this.ollamaUrl()}/api/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.ollamaModel(), prompt: text.slice(0, 4000) }),
      });
      if (!res.ok) {
        this.logger.warn(`Embedding falhou: ${res.status}`);
        return null;
      }
      const data = (await res.json()) as { embedding?: number[] };
      return Array.isArray(data.embedding) ? data.embedding : null;
    } catch (err) {
      this.logger.warn(`Embedding erro: ${(err as Error).message}`);
      return null;
    }
  }

  /** Chama o modelo de chat do Ollama. */
  async generate(prompt: string, context?: string): Promise<string> {
    const fullPrompt = context
      ? `Contexto:\n${context}\n\nPergunta: ${prompt}\n\nResponda em português, de forma clara e objetiva, baseando-se no contexto quando disponível.`
      : `Pergunta: ${prompt}\n\nResponda em português, de forma clara e objetiva.`;
    try {
      const res = await fetch(`${this.ollamaUrl()}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.ollamaModel(),
          prompt: fullPrompt,
          stream: false,
        }),
      });
      if (!res.ok) {
        return `Erro ao consultar o modelo: ${res.status}`;
      }
      const data = (await res.json()) as { response?: string };
      return (data.response ?? '').trim() || 'Sem resposta do modelo.';
    } catch (err) {
      return `Erro de comunicação com o Ollama: ${(err as Error).message}`;
    }
  }

  /** Divide texto em chunks com sobreposição. */
  chunk(text: string): string[] {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean.length === 0) {
      return [];
    }
    const chunks: string[] = [];
    let start = 0;
    while (start < clean.length) {
      const end = Math.min(start + CHUNK_SIZE, clean.length);
      chunks.push(clean.slice(start, end));
      if (end >= clean.length) {
        break;
      }
      start = end - CHUNK_OVERLAP;
      if (start < 0) {
        start = 0;
      }
    }
    return chunks;
  }

  /** Ingere um documento: cria registro, chunks e embeddings. */
  async ingest(title: string, content: string, source?: string, type?: string): Promise<{ id: string; chunkCount: number }> {
    const doc = await this.prisma.document.create({
      data: {
        title,
        source: source ?? null,
        content,
        type: type ?? 'knowledge',
        status: 'processing',
      },
    });

    const chunks = this.chunk(content);
    let count = 0;
    for (let i = 0; i < chunks.length; i++) {
      const emb = await this.embed(chunks[i]);
      await this.prisma.chunk.create({
        data: {
          documentId: doc.id,
          content: chunks[i],
          embedding: emb ? JSON.stringify(emb) : null,
          position: i,
        },
      });
      count++;
    }

    await this.prisma.document.update({
      where: { id: doc.id },
      data: { status: 'ready', chunkCount: count },
    });

    return { id: doc.id, chunkCount: count };
  }

  /** Atualiza um documento existente e regera os chunks e embeddings. */
  async update(
    id: string,
    data: { title?: string; content?: string; source?: string | null; type?: string },
  ): Promise<{ id: string; chunkCount: number } | null> {
    const existing = await this.prisma.document.findUnique({ where: { id } });
    if (!existing) {
      return null;
    }
    const title = data.title ?? existing.title;
    const content = data.content ?? existing.content;
    const source = data.source === undefined ? existing.source : data.source;
    const type = data.type ?? existing.type;

    await this.prisma.document.update({
      where: { id },
      data: { title, source, content, type, status: 'processing', chunkCount: 0 },
    });
    await this.prisma.chunk.deleteMany({ where: { documentId: id } });

    const chunks = this.chunk(content);
    let count = 0;
    for (let i = 0; i < chunks.length; i++) {
      const emb = await this.embed(chunks[i]);
      await this.prisma.chunk.create({
        data: {
          documentId: id,
          content: chunks[i],
          embedding: emb ? JSON.stringify(emb) : null,
          position: i,
        },
      });
      count++;
    }

    await this.prisma.document.update({
      where: { id },
      data: { status: 'ready', chunkCount: count },
    });

    return { id, chunkCount: count };
  }

  /** Busca chunks mais relevantes para uma query. */
  async search(query: string, topK: number = TOP_K): Promise<{ chunkId: string; content: string; score: number; documentTitle: string }[]> {
    const qEmb = await this.embed(query);
    const allChunks = await this.prisma.chunk.findMany({
      include: { document: { select: { title: true } } },
    });

    if (allChunks.length === 0) {
      return [];
    }

    const scored = allChunks.map((c) => {
      let score = 0;
      if (qEmb && c.embedding) {
        try {
          const emb = JSON.parse(c.embedding) as number[];
          score = cosine(qEmb, emb);
        } catch {
          score = 0;
        }
      } else {
        // fallback lexical
        const qWords = query.toLowerCase().split(/\s+/);
        const cLower = c.content.toLowerCase();
        score = qWords.filter((w) => w.length > 2 && cLower.includes(w)).length / Math.max(qWords.length, 1);
      }
      return {
        chunkId: c.id,
        content: c.content,
        score,
        documentTitle: c.document.title,
      };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }
}
