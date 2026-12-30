import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

interface OllamaStatus {
  reachable: boolean;
  activeModel: string;
  modelAvailable: boolean;
}

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async health(): Promise<Record<string, unknown>> {
    const version = process.env.TRIBUTAI_VERSION ?? '0.1.0';
    let database = 'ok';
    try {
      await this.prisma.$queryRawUnsafe('SELECT 1');
    } catch {
      database = 'error';
    }

    const ollama = await this.checkOllama();
    const status = database === 'ok' ? 'ok' : 'degraded';

    return {
      status,
      service: 'tributai-backend',
      version,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      database,
      ollama,
      llm: {
        provider: (process.env.LLM_PROVIDER ?? 'ollama').trim().toLowerCase(),
        model: process.env.LLM_PROVIDER === 'openai'
          ? (process.env.LLM_MODEL || process.env.OLLAMA_MODEL || '')
          : (process.env.OLLAMA_MODEL ?? ''),
        embedModel: process.env.OLLAMA_EMBED_MODEL ?? '',
      },
      webSearch: {
        enabled: (process.env.WEB_SEARCH_ENABLED ?? 'true').trim().toLowerCase() !== 'false',
      },
    };
  }

  private async checkOllama(): Promise<OllamaStatus> {
    const baseUrl = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';
    const activeModel = process.env.OLLAMA_MODEL ?? '';
    try {
      const response = await fetch(`${baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) {
        return { reachable: false, activeModel, modelAvailable: false };
      }
      const data = (await response.json()) as { models?: Array<{ name?: string; model?: string }> };
      const names = (data.models ?? []).map((m) => m.name ?? m.model ?? '');
      return {
        reachable: true,
        activeModel,
        modelAvailable: activeModel.length > 0 && names.includes(activeModel),
      };
    } catch {
      return { reachable: false, activeModel, modelAvailable: false };
    }
  }
}
