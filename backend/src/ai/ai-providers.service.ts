import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  AI_CATEGORIES,
  AI_PROVIDER_TYPES,
  adapterForType,
  adapterSupports,
  type AiAdapter,
  type AiCategory,
  type AiProviderStatus,
  type AiProviderType,
  type RuntimeProvider,
} from './ai-adapters';
import { decryptSecret, encryptSecret, last4, sanitizeError } from './credential-crypto';

export class AiLimitExceededError extends Error {
  readonly code = 'AI_LIMIT_EXCEEDED';
  constructor(message = 'Limite mensal de consumo do provedor de IA excedido.') {
    super(message);
    this.name = 'AiLimitExceededError';
  }
}

export class AiUnavailableError extends Error {
  readonly code = 'AI_UNAVAILABLE';
  constructor(message = 'Serviço de IA indisponível no momento.') {
    super(message);
    this.name = 'AiUnavailableError';
  }
}

export interface ToolPurposeMeta {
  purpose: string;
  label: string;
  group: 'llm' | 'embeddings' | 'search' | 'builtin';
  description: string;
}

export const TOOL_PURPOSES: ToolPurposeMeta[] = [
  { purpose: 'chat_base', label: 'Resposta com base interna (RAG)', group: 'llm', description: 'Gera a resposta usando trechos da base de conhecimento.' },
  { purpose: 'chat_web', label: 'Resposta com pesquisa externa', group: 'llm', description: 'Gera a resposta a partir de fontes externas encontradas na web.' },
  { purpose: 'chat_general', label: 'Resposta geral', group: 'llm', description: 'Gera resposta com conhecimento geral quando a base não tem a informação.' },
  { purpose: 'embeddings', label: 'Embeddings', group: 'embeddings', description: 'Modelo usado para vetorizar trechos e perguntas.' },
  { purpose: 'web_search', label: 'Pesquisa externa', group: 'search', description: 'Provedor de busca na internet usado pelo chat.' },
  { purpose: 'extraction', label: 'Extração de conteúdo', group: 'builtin', description: 'Leitura e extração segura de texto de links (embutida).' },
  { purpose: 'reranking', label: 'Reranking', group: 'builtin', description: 'Reordenação e deduplicação dos trechos recuperados (embutida).' },
  { purpose: 'fallback', label: 'Fallback geral de IA', group: 'llm', description: 'Provedor alternativo usado quando a ferramenta principal falha ou é desativada.' },
];

const PENDING_REVIEW_STATUSES = new Set(['invalid_credentials', 'rate_limited', 'unavailable', 'disconnected', 'disabled']);

export interface RuntimeCandidate {
  role: 'primary' | 'fallback';
  provider: RuntimeProvider;
  model: string | null;
}

export interface ToolResolution {
  configured: boolean;
  active: boolean;
  candidates: RuntimeCandidate[];
}

export interface ProviderInput {
  name?: string;
  category?: string;
  type?: string;
  baseUrl?: string | null;
  apiKey?: string | null;
  active?: boolean;
  timeoutMs?: number;
  config?: Record<string, any> | string | null;
  monthlyTokenLimit?: number | null;
  monthlyCostLimit?: number | null;
}

@Injectable()
export class AiProvidersService {
  private readonly logger = new Logger('AiProvidersService');

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  // -------------------------------------------------------------------------
  // Serialização e validação
  // -------------------------------------------------------------------------

  private parseJson(raw: string | null | undefined): Record<string, any> {
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  serializeModel(m: any) {
    return {
      id: m.id,
      providerId: m.providerId,
      name: m.name,
      kind: m.kind,
      manual: m.manual,
      active: m.active,
      createdAt: m.createdAt,
    };
  }

  serializeProvider(p: any) {
    return {
      id: p.id,
      name: p.name,
      category: p.category,
      type: p.type,
      baseUrl: p.baseUrl,
      hasKey: !!p.apiKeyCiphertext,
      apiKeyLast4: p.apiKeyLast4 ?? null,
      keyUpdatedAt: p.keyUpdatedAt ?? null,
      active: p.active,
      timeoutMs: p.timeoutMs,
      config: this.parseJson(p.config),
      status: p.active ? p.status : 'disabled',
      lastCheckedAt: p.lastCheckedAt ?? null,
      lastError: p.lastError ?? null,
      monthlyTokenLimit: p.monthlyTokenLimit ?? null,
      monthlyCostLimit: p.monthlyCostLimit ?? null,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      models: Array.isArray(p.models) ? p.models.map((m: any) => this.serializeModel(m)) : [],
    };
  }

  private validateTypeCategory(type: string, category: string): void {
    if (!AI_PROVIDER_TYPES.includes(type as AiProviderType)) {
      throw new BadRequestException(`Tipo de provedor inválido: ${type}.`);
    }
    if (!AI_CATEGORIES.includes(category as AiCategory)) {
      throw new BadRequestException(`Categoria inválida: ${category}.`);
    }
    if (!adapterSupports(type, category)) {
      throw new BadRequestException(`O tipo ${type} não suporta a categoria ${category}.`);
    }
  }

  private normalizeBaseUrl(value: string | null | undefined, type: string, required = false): string | null {
    const trimmed = (value ?? '').trim();
    const adapter = adapterForType(type);
    const resolved = trimmed || adapter?.defaultBaseUrl || null;
    if (!resolved) {
      if (required) throw new BadRequestException('Informe o endpoint (base URL) do provedor.');
      return null;
    }
    let url: URL;
    try {
      url = new URL(resolved);
    } catch {
      throw new BadRequestException('Endpoint (base URL) inválido.');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new BadRequestException('Endpoint deve usar http ou https.');
    }
    return resolved.replace(/\/+$/, '');
  }

  private normalizeConfig(value: ProviderInput['config']): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) return null;
      try {
        const parsed = JSON.parse(trimmed);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('objeto');
        }
        return JSON.stringify(parsed);
      } catch {
        throw new BadRequestException('Configuração deve ser um objeto JSON.');
      }
    }
    return JSON.stringify(value);
  }

  async auditLog(actorUserId: string | undefined, action: string, resourceId: string, metadata?: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.log({
        orgId: null,
        action,
        resourceType: 'AiCentral',
        resourceId,
        actorUserId: actorUserId ?? null,
        actorType: 'admin',
        metadata,
      });
    } catch (err) {
      this.logger.warn(`Falha ao auditar ${action}: ${sanitizeError(err)}`);
    }
  }

  // -------------------------------------------------------------------------
  // Provedores (CRUD)
  // -------------------------------------------------------------------------

  async listProviders() {
    const rows = await this.prisma.aiProvider.findMany({
      include: { models: { orderBy: [{ kind: 'asc' }, { name: 'asc' }] } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((p) => this.serializeProvider(p));
  }

  async getProvider(id: string) {
    const row = await this.prisma.aiProvider.findUnique({
      where: { id },
      include: { models: { orderBy: [{ kind: 'asc' }, { name: 'asc' }] } },
    });
    if (!row) throw new NotFoundException('Provedor não encontrado.');
    return this.serializeProvider(row);
  }

  async createProvider(input: ProviderInput, actorUserId?: string) {
    const name = (input.name ?? '').trim();
    if (!name) throw new BadRequestException('Informe o nome do provedor.');
    const category = (input.category ?? '').trim();
    const type = (input.type ?? '').trim();
    this.validateTypeCategory(type, category);
    const baseUrl = this.normalizeBaseUrl(input.baseUrl, type);
    const config = this.normalizeConfig(input.config);
    const timeoutMs = input.timeoutMs ?? 30000;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300000) {
      throw new BadRequestException('Timeout deve estar entre 1000 e 300000 ms.');
    }
    const apiKey = (input.apiKey ?? '').trim();
    let apiKeyCiphertext: string | null = null;
    let apiKeyLast4: string | null = null;
    let keyUpdatedAt: Date | null = null;
    if (apiKey) {
      apiKeyCiphertext = encryptSecret(apiKey);
      apiKeyLast4 = last4(apiKey);
      keyUpdatedAt = new Date();
    }
    const active = input.active !== false;
    const row = await this.prisma.aiProvider.create({
      data: {
        name,
        category,
        type,
        baseUrl,
        apiKeyCiphertext,
        apiKeyLast4,
        keyUpdatedAt,
        active,
        timeoutMs,
        config,
        status: active ? 'unknown' : 'disabled',
        monthlyTokenLimit: input.monthlyTokenLimit ?? null,
        monthlyCostLimit: input.monthlyCostLimit ?? null,
      },
      include: { models: true },
    });
    await this.auditLog(actorUserId, 'ai.provider.create', row.id, { type, category, active, hasKey: !!apiKeyCiphertext });
    return this.serializeProvider(row);
  }

  async updateProvider(id: string, input: ProviderInput, actorUserId?: string) {
    const existing = await this.prisma.aiProvider.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Provedor não encontrado.');
    const data: any = {};
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name) throw new BadRequestException('Informe o nome do provedor.');
      data.name = name;
    }
    if (input.baseUrl !== undefined) {
      data.baseUrl = this.normalizeBaseUrl(input.baseUrl, existing.type);
    }
    if (input.timeoutMs !== undefined) {
      if (!Number.isInteger(input.timeoutMs) || input.timeoutMs < 1000 || input.timeoutMs > 300000) {
        throw new BadRequestException('Timeout deve estar entre 1000 e 300000 ms.');
      }
      data.timeoutMs = input.timeoutMs;
    }
    if (input.config !== undefined) {
      data.config = this.normalizeConfig(input.config);
    }
    if (input.monthlyTokenLimit !== undefined) {
      if (input.monthlyTokenLimit !== null && (!Number.isInteger(input.monthlyTokenLimit) || input.monthlyTokenLimit < 0)) {
        throw new BadRequestException('Limite mensal de tokens inválido.');
      }
      data.monthlyTokenLimit = input.monthlyTokenLimit;
    }
    if (input.monthlyCostLimit !== undefined) {
      if (input.monthlyCostLimit !== null && (typeof input.monthlyCostLimit !== 'number' || input.monthlyCostLimit < 0)) {
        throw new BadRequestException('Limite mensal de custo inválido.');
      }
      data.monthlyCostLimit = input.monthlyCostLimit;
    }
    if (input.active !== undefined) {
      data.active = input.active;
      if (!input.active) {
        data.status = 'disabled';
      } else if (!existing.active || existing.status === 'disabled') {
        data.status = 'unknown';
      }
    }
    if (input.apiKey !== undefined) {
      const key = (input.apiKey ?? '').trim();
      if (key) {
        data.apiKeyCiphertext = encryptSecret(key);
        data.apiKeyLast4 = last4(key);
        data.keyUpdatedAt = new Date();
        data.status = data.active === false ? 'disabled' : 'unknown';
        data.lastError = null;
      } else {
        data.apiKeyCiphertext = null;
        data.apiKeyLast4 = null;
        data.keyUpdatedAt = null;
      }
    }
    const row = await this.prisma.aiProvider.update({ where: { id }, data, include: { models: true } });
    await this.auditLog(actorUserId, 'ai.provider.update', id, {
      fields: Object.keys(data).filter((k) => k !== 'apiKeyCiphertext' && k !== 'apiKeyLast4'),
      active: row.active,
    });
    return this.serializeProvider(row);
  }

  async updateCredential(id: string, apiKey: string | null | undefined, actorUserId?: string) {
    const existing = await this.prisma.aiProvider.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Provedor não encontrado.');
    const key = (apiKey ?? '').trim();
    const row = await this.prisma.aiProvider.update({
      where: { id },
      data: key
        ? {
            apiKeyCiphertext: encryptSecret(key),
            apiKeyLast4: last4(key),
            keyUpdatedAt: new Date(),
            status: existing.active ? 'unknown' : 'disabled',
            lastError: null,
          }
        : { apiKeyCiphertext: null, apiKeyLast4: null, keyUpdatedAt: null, lastError: null },
      include: { models: true },
    });
    await this.auditLog(actorUserId, 'ai.provider.credential.update', id, { hasKey: !!key });
    return this.serializeProvider(row);
  }

  async deleteProvider(id: string, actorUserId?: string) {
    const existing = await this.prisma.aiProvider.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Provedor não encontrado.');
    await this.prisma.aiProvider.delete({ where: { id } });
    await this.auditLog(actorUserId, 'ai.provider.delete', id, { type: existing.type, category: existing.category });
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Runtime helpers
  // -------------------------------------------------------------------------

  runtimeOf(provider: any): RuntimeProvider {
    let apiKey = '';
    if (provider.apiKeyCiphertext) {
      try {
        apiKey = decryptSecret(provider.apiKeyCiphertext);
      } catch {
        apiKey = '';
      }
    }
    return {
      id: provider.id,
      name: provider.name,
      category: provider.category,
      type: provider.type,
      baseUrl: provider.baseUrl ?? null,
      apiKey,
      timeoutMs: Number(provider.timeoutMs) || 30000,
      config: this.parseJson(provider.config),
    };
  }

  private secretList(provider: any): string[] {
    const list: string[] = [];
    if (provider?.apiKeyCiphertext) {
      try {
        list.push(decryptSecret(provider.apiKeyCiphertext));
      } catch {
        // ignora falha de decriptação
      }
    }
    const config = this.parseJson(provider?.config);
    for (const value of Object.values(config)) {
      if (typeof value === 'string' && value.length >= 8 && /key|token|secret/i.test(value)) list.push(value);
    }
    return list;
  }

  sanitizeFor(provider: any, err: unknown): string {
    return sanitizeError(err, this.secretList(provider));
  }

  // -------------------------------------------------------------------------
  // Teste de conexão e modelos
  // -------------------------------------------------------------------------

  async testProvider(id: string, actorUserId?: string, opts?: { model?: string }) {
    const row = await this.prisma.aiProvider.findUnique({ where: { id }, include: { models: true } });
    if (!row) throw new NotFoundException('Provedor não encontrado.');
    if (!row.active) {
      const result = { ok: false, status: 'disabled' as AiProviderStatus, latencyMs: 0, message: 'Provedor desativado; nenhuma chamada foi feita.' };
      await this.prisma.aiProvider.update({ where: { id }, data: { status: 'disabled', lastCheckedAt: new Date(), lastError: null } });
      await this.recordUsage({ providerId: row.id, providerName: row.name, providerType: row.type, purpose: 'test', model: opts?.model ?? null, latencyMs: 0, ok: false, error: result.message });
      return result;
    }
    const adapter = adapterForType(row.type);
    if (!adapter) throw new BadRequestException('Tipo de provedor sem adaptador.');
    const started = Date.now();
    const runtime = this.runtimeOf(row);
    let result;
    try {
      const chosenModel = opts?.model || row.models.find((m) => m.active)?.name || null;
      result = await adapter.test(runtime, { model: chosenModel });
    } catch (err) {
      result = { ok: false, status: 'unavailable' as AiProviderStatus, latencyMs: Date.now() - started, message: this.sanitizeFor(row, err) };
    }
    const latencyMs = Number.isFinite(result.latencyMs) ? result.latencyMs : Date.now() - started;
    const message = result.message ? this.sanitizeFor(row, result.message) : undefined;
    const status: AiProviderStatus = result.ok ? 'connected' : (PENDING_REVIEW_STATUSES.has(result.status) ? result.status : 'unavailable');
    await this.prisma.aiProvider.update({
      where: { id },
      data: { status, lastCheckedAt: new Date(), lastError: result.ok ? null : message ?? 'Falha na verificação.' },
    });
    await this.recordUsage({
      providerId: row.id,
      providerName: row.name,
      providerType: row.type,
      purpose: 'test',
      model: opts?.model ?? null,
      latencyMs,
      ok: result.ok,
      error: result.ok ? undefined : message ?? 'Falha na verificação.',
    });
    await this.auditLog(actorUserId, 'ai.provider.test', id, { ok: result.ok, status, latencyMs });
    return { ok: result.ok, status, latencyMs, message, models: result.models, sample: result.sample };
  }

  async discoverModels(id: string, actorUserId?: string) {
    const row = await this.prisma.aiProvider.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Provedor não encontrado.');
    const adapter = adapterForType(row.type);
    if (!adapter?.listModels) throw new BadRequestException('Este provedor não oferece listagem automática de modelos; cadastre manualmente.');
    try {
      const models = await adapter.listModels(this.runtimeOf(row));
      const saved: any[] = [];
      for (const m of models.slice(0, 300)) {
        const existing = await this.prisma.aiModel.findUnique({
          where: { providerId_name_kind: { providerId: id, name: m.name, kind: m.kind } },
        });
        if (existing) {
          saved.push(existing);
        } else {
          saved.push(await this.prisma.aiModel.create({ data: { providerId: id, name: m.name, kind: m.kind, manual: false } }));
        }
      }
      await this.auditLog(actorUserId, 'ai.provider.models.discover', id, { count: saved.length });
      return { ok: true, models: saved.map((m) => this.serializeModel(m)) };
    } catch (err) {
      const message = this.sanitizeFor(row, err);
      await this.prisma.aiProvider.update({ where: { id }, data: { status: 'unavailable', lastCheckedAt: new Date(), lastError: message } });
      throw new BadRequestException(`Não foi possível listar modelos: ${message}`);
    }
  }

  async addModel(id: string, input: { name?: string; kind?: string }, actorUserId?: string) {
    const row = await this.prisma.aiProvider.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Provedor não encontrado.');
    const name = (input.name ?? '').trim();
    if (!name) throw new BadRequestException('Informe o nome do modelo.');
    const kind = input.kind === 'embedding' ? 'embedding' : 'chat';
    try {
      const model = await this.prisma.aiModel.upsert({
        where: { providerId_name_kind: { providerId: id, name, kind } },
        update: { active: true },
        create: { providerId: id, name, kind, manual: true },
      });
      await this.auditLog(actorUserId, 'ai.provider.model.add', id, { model: name, kind });
      return this.serializeModel(model);
    } catch {
      throw new BadRequestException('Não foi possível cadastrar o modelo.');
    }
  }

  async removeModel(id: string, modelId: string, actorUserId?: string) {
    const model = await this.prisma.aiModel.findFirst({ where: { id: modelId, providerId: id } });
    if (!model) throw new NotFoundException('Modelo não encontrado.');
    await this.prisma.aiModel.delete({ where: { id: modelId } });
    await this.auditLog(actorUserId, 'ai.provider.model.remove', id, { model: model.name, kind: model.kind });
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // Ferramentas (propósitos)
  // -------------------------------------------------------------------------

  async listTools() {
    const rows = await this.prisma.aiToolConfig.findMany({
      include: { primaryProvider: true, primaryModel: true, fallbackProvider: true, fallbackModel: true },
    });
    const byPurpose = new Map(rows.map((r) => [r.purpose, r]));
    return TOOL_PURPOSES.map((meta) => {
      const row = byPurpose.get(meta.purpose);
      return {
        purpose: meta.purpose,
        label: meta.label,
        group: meta.group,
        description: meta.description,
        active: row ? row.active : true,
        configured: !!row,
        primaryProviderId: row?.primaryProviderId ?? null,
        primaryProviderName: row?.primaryProvider?.name ?? null,
        primaryModelId: row?.primaryModelId ?? null,
        primaryModelName: row?.primaryModel?.name ?? null,
        fallbackProviderId: row?.fallbackProviderId ?? null,
        fallbackProviderName: row?.fallbackProvider?.name ?? null,
        fallbackModelId: row?.fallbackModelId ?? null,
        fallbackModelName: row?.fallbackModel?.name ?? null,
        updatedAt: row?.updatedAt ?? null,
      };
    });
  }

  async setTool(purpose: string, input: any, actorUserId?: string) {
    const meta = TOOL_PURPOSES.find((p) => p.purpose === purpose);
    if (!meta) throw new BadRequestException(`Ferramenta inválida: ${purpose}.`);
    const active = input?.active !== false;
    if (meta.group === 'builtin') {
      const row = await this.prisma.aiToolConfig.upsert({
        where: { purpose },
        update: { active },
        create: { purpose, active },
      });
      await this.auditLog(actorUserId, 'ai.tool.update', purpose, { active });
      return this.serializeToolRow(row);
    }
    const validateProvider = async (providerId: string | null | undefined, label: string) => {
      if (!providerId) return null;
      const provider = await this.prisma.aiProvider.findUnique({ where: { id: providerId } });
      if (!provider) throw new BadRequestException(`${label}: provedor não encontrado.`);
      const allowed =
        meta.group === 'search'
          ? ['search']
          : meta.group === 'embeddings'
            ? ['embeddings', 'llm']
            : ['llm'];
      if (!allowed.includes(provider.category)) {
        throw new BadRequestException(`${label}: categoria do provedor (${provider.category}) não atende a ferramenta ${purpose}.`);
      }
      return provider;
    };
    const validateModel = async (modelId: string | null | undefined, providerId: string | null | undefined, expectedKind: 'chat' | 'embedding', label: string) => {
      if (!modelId) return null;
      if (!providerId) throw new BadRequestException(`${label}: selecione o provedor do modelo.`);
      const model = await this.prisma.aiModel.findUnique({ where: { id: modelId } });
      if (!model || model.providerId !== providerId) {
        throw new BadRequestException(`${label}: modelo não pertence ao provedor selecionado.`);
      }
      if (meta.group === 'embeddings' && model.kind !== 'embedding' && model.kind !== 'chat') {
        throw new BadRequestException(`${label}: tipo de modelo incompatível.`);
      }
      if (meta.group === 'llm' && model.kind !== expectedKind) {
        throw new BadRequestException(`${label}: selecione um modelo de chat.`);
      }
      return model;
    };

    const primaryProviderId = input?.primaryProviderId ?? null;
    const fallbackProviderId = input?.fallbackProviderId ?? null;
    const primaryModelId = input?.primaryModelId ?? null;
    const fallbackModelId = input?.fallbackModelId ?? null;
    await validateProvider(primaryProviderId, 'Principal');
    await validateProvider(fallbackProviderId, 'Alternativo');
    await validateModel(primaryModelId, primaryProviderId, 'chat', 'Principal');
    await validateModel(fallbackModelId, fallbackProviderId, 'chat', 'Alternativo');

    const row = await this.prisma.aiToolConfig.upsert({
      where: { purpose },
      update: { active, primaryProviderId, primaryModelId, fallbackProviderId, fallbackModelId },
      create: { purpose, active, primaryProviderId, primaryModelId, fallbackProviderId, fallbackModelId },
    });
    await this.auditLog(actorUserId, 'ai.tool.update', purpose, {
      active,
      primaryProviderId,
      primaryModelId,
      fallbackProviderId,
      fallbackModelId,
    });
    return this.serializeToolRow(row);
  }

  private serializeToolRow(row: any) {
    return {
      purpose: row.purpose,
      active: row.active,
      primaryProviderId: row.primaryProviderId ?? null,
      primaryModelId: row.primaryModelId ?? null,
      fallbackProviderId: row.fallbackProviderId ?? null,
      fallbackModelId: row.fallbackModelId ?? null,
      updatedAt: row.updatedAt,
    };
  }

  // -------------------------------------------------------------------------
  // Resolução dinâmica de provedor/modelo por ferramenta
  // -------------------------------------------------------------------------

  private async monthUsage(providerId: string): Promise<{ tokens: number; costUsd: number }> {
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const agg = await this.prisma.aiUsageLog.aggregate({
      where: { providerId, ok: true, createdAt: { gte: start } },
      _sum: { totalTokens: true, costUsd: true },
    });
    return {
      tokens: agg._sum.totalTokens ?? 0,
      costUsd: agg._sum.costUsd ?? 0,
    };
  }

  async isOverLimit(row: any): Promise<boolean> {
    if (row.monthlyTokenLimit === null || row.monthlyTokenLimit === undefined) {
      if (row.monthlyCostLimit === null || row.monthlyCostLimit === undefined) return false;
    }
    const usage = await this.monthUsage(row.id);
    if (row.monthlyTokenLimit !== null && row.monthlyTokenLimit !== undefined && usage.tokens >= row.monthlyTokenLimit) return true;
    if (row.monthlyCostLimit !== null && row.monthlyCostLimit !== undefined && usage.costUsd >= row.monthlyCostLimit) return true;
    return false;
  }

  private modelNameFor(provider: any, model: any, meta: ToolPurposeMeta | null): string | null {
    if (model?.name) return model.name;
    const config = this.parseJson(provider.config);
    if (meta?.group === 'embeddings') {
      return config.embedModel || config.embeddingModel || null;
    }
    return config.chatModel || config.model || null;
  }

  /** Modelos gratuitos (ex.: sufixo ":free" do OpenRouter). */
  private isFreeModel(name: string): boolean {
    return /:free$/i.test(String(name ?? '').trim());
  }

  /**
   * Escolhe automaticamente modelos ativos do provedor quando a ferramenta não
   * fixa um modelo. Em chat, quando existem modelos gratuitos (ex.: sufixo
   * ":free" do OpenRouter), usa só os gratuitos e devolve vários candidatos:
   * evita HTTP 402 (conta sem créditos) e permite cair para outro gratuito
   * quando um está com limite temporário (HTTP 429).
   */
  private async pickAutoModels(provider: any, kind: 'chat' | 'embedding'): Promise<string[]> {
    const models = await this.prisma.aiModel.findMany({
      where: { providerId: provider.id, kind, active: true },
      orderBy: { createdAt: 'asc' },
    });
    if (models.length === 0) return [];
    if (kind === 'chat') {
      const free = models.filter((m: any) => this.isFreeModel(m.name));
      if (free.length > 0) return free.slice(0, 6).map((m: any) => m.name);
    }
    return [models[0].name];
  }

  private async resolveRow(row: any, meta: ToolPurposeMeta, role: 'primary' | 'fallback', out: RuntimeCandidate[]): Promise<void> {
    const allowed = meta.group === 'search' ? ['search'] : meta.group === 'embeddings' ? ['embeddings', 'llm'] : ['llm'];
    const provider = role === 'primary' ? row.primaryProvider : row.fallbackProvider;
    const model = role === 'primary' ? row.primaryModel : row.fallbackModel;
    if (!provider) return;
    if (!provider.active) return;
    if (!allowed.includes(provider.category)) return;
    const adapter = adapterForType(provider.type);
    if (!adapter) return;
    if (meta.group === 'llm' && !adapter.chat) return;
    if (meta.group === 'embeddings' && !adapter.embed) return;
    if (meta.group === 'search' && !adapter.webSearch) return;
    if (await this.isOverLimit(provider)) {
      if (provider.status !== 'rate_limited') {
        await this.prisma.aiProvider.update({ where: { id: provider.id }, data: { status: 'rate_limited', lastError: 'Limite mensal de consumo excedido.' } }).catch(() => {});
      }
      return;
    }
    const modelName = this.modelNameFor(provider, model, meta);
    if (modelName) {
      out.push({ role, provider: this.runtimeOf(provider), model: modelName });
      return;
    }
    if (meta.group === 'search') {
      out.push({ role, provider: this.runtimeOf(provider), model: null });
      return;
    }
    // Sem modelo explícito na ferramenta: escolhe modelos ativos do provedor
    // (em chat, prioriza os gratuitos quando existirem).
    const kind = meta.group === 'embeddings' ? 'embedding' : 'chat';
    const names = await this.pickAutoModels(provider, kind);
    for (const name of names) {
      out.push({ role, provider: this.runtimeOf(provider), model: name });
    }
  }

  /**
   * Seleção automática quando a ferramenta não tem configuração explícita:
   * usa os provedores ativos da central, sempre priorizando APIs externas
   * (OpenRouter, OpenAI-compatible, Gemini) antes de Ollama local.
   */
  private async autoCandidates(meta: ToolPurposeMeta): Promise<RuntimeCandidate[]> {
    if (meta.group === 'builtin') return [];
    const categoryAllowed =
      meta.group === 'llm' ? ['llm'] : meta.group === 'embeddings' ? ['embeddings'] : ['search'];
    const providers = await this.prisma.aiProvider.findMany({
      where: { active: true, category: { in: categoryAllowed } },
      include: { models: { where: { active: true }, orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'asc' },
    });
    const locality = (type: string) => (type === 'ollama' ? 1 : 0);
    const ordered = [...providers].sort((a, b) => locality(a.type) - locality(b.type));
    const candidates: RuntimeCandidate[] = [];
    for (const provider of ordered) {
      const adapter = adapterForType(provider.type);
      if (!adapter) continue;
      if (meta.group === 'llm' && !adapter.chat) continue;
      if (meta.group === 'embeddings' && !adapter.embed) continue;
      if (meta.group === 'search' && !adapter.webSearch) continue;
      if (await this.isOverLimit(provider)) continue;
      if (meta.group === 'search') {
        candidates.push({ role: 'primary', provider: this.runtimeOf(provider), model: null });
        continue;
      }
      const config = this.parseJson(provider.config);
      if (meta.group === 'embeddings') {
        const embedName =
          config.embedModel ||
          config.embeddingModel ||
          provider.models.find((m: any) => m.kind === 'embedding')?.name ||
          null;
        if (!embedName) continue;
        candidates.push({ role: 'primary', provider: this.runtimeOf(provider), model: embedName });
        continue;
      }
      const explicitChat = config.chatModel || config.model || null;
      if (explicitChat) {
        candidates.push({ role: 'primary', provider: this.runtimeOf(provider), model: explicitChat });
        continue;
      }
      const chatModels = provider.models.filter((m: any) => m.kind === 'chat');
      const freeChat = chatModels.filter((m: any) => this.isFreeModel(m.name));
      const chosen = freeChat.length > 0 ? freeChat.slice(0, 6) : chatModels.slice(0, 1);
      for (const m of chosen) {
        candidates.push({ role: 'primary', provider: this.runtimeOf(provider), model: m.name });
      }
    }
    return candidates;
  }

  async resolveTool(purpose: string): Promise<ToolResolution> {
    const meta = TOOL_PURPOSES.find((p) => p.purpose === purpose);
    if (!meta || meta.group === 'builtin') {
      return { configured: false, active: true, candidates: [] };
    }
    const row = await this.prisma.aiToolConfig.findUnique({
      where: { purpose },
      include: { primaryProvider: true, primaryModel: true, fallbackProvider: true, fallbackModel: true },
    });
    if (!row) {
      // Sem configuração explícita: usa a central como padrão (APIs primeiro).
      const auto = await this.autoCandidates(meta);
      if (auto.length > 0) return { configured: true, active: true, candidates: auto };
      return { configured: false, active: false, candidates: [] };
    }
    if (!row.active) return { configured: true, active: false, candidates: [] };
    const candidates: RuntimeCandidate[] = [];
    await this.resolveRow(row, meta, 'primary', candidates);
    await this.resolveRow(row, meta, 'fallback', candidates);
    if (candidates.length === 0 && meta.group === 'embeddings') {
      // Ferramenta de embeddings apontando para provedor sem modelo de embedding
      // (ex.: provedor de chat): tenta provedores de embeddings da central e,
      // se não houver, devolve não configurada para usar o Ollama do ambiente.
      const auto = await this.autoCandidates(meta);
      if (auto.length > 0) return { configured: true, active: true, candidates: auto };
      return { configured: false, active: false, candidates: [] };
    }
    if (purpose !== 'fallback') {
      const fb = await this.prisma.aiToolConfig.findUnique({
        where: { purpose: 'fallback' },
        include: { primaryProvider: true, primaryModel: true, fallbackProvider: true, fallbackModel: true },
      });
      if (fb?.active) {
        const fbMeta = TOOL_PURPOSES.find((p) => p.purpose === 'fallback')!;
        const extra: RuntimeCandidate[] = [];
        await this.resolveRow(fb, fbMeta, 'primary', extra);
        await this.resolveRow(fb, fbMeta, 'fallback', extra);
        for (const c of extra) {
          if (!candidates.some((x) => x.provider.id === c.provider.id && x.model === c.model)) {
            candidates.push({ ...c, role: 'fallback' });
          }
        }
      }
    }
    return { configured: true, active: true, candidates };
  }

  // -------------------------------------------------------------------------
  // Consumo e erros
  // -------------------------------------------------------------------------

  async recordUsage(entry: {
    providerId?: string | null;
    providerName?: string | null;
    providerType?: string | null;
    purpose: string;
    model?: string | null;
    promptTokens?: number | null;
    completionTokens?: number | null;
    totalTokens?: number | null;
    costUsd?: number | null;
    latencyMs: number;
    ok: boolean;
    error?: string | null;
  }): Promise<void> {
    try {
      let error = entry.error ?? null;
      if (error) {
        let secrets: string[] = [];
        if (entry.providerId) {
          const row = await this.prisma.aiProvider.findUnique({ where: { id: entry.providerId } });
          secrets = this.secretList(row);
        }
        error = sanitizeError(error, secrets);
      }
      await this.prisma.aiUsageLog.create({
        data: {
          providerId: entry.providerId ?? null,
          providerName: entry.providerName ?? null,
          providerType: entry.providerType ?? null,
          purpose: entry.purpose,
          model: entry.model ?? null,
          promptTokens: entry.promptTokens ?? null,
          completionTokens: entry.completionTokens ?? null,
          totalTokens: entry.totalTokens ?? null,
          costUsd: entry.costUsd ?? null,
          latencyMs: Math.max(0, Math.round(entry.latencyMs)),
          ok: entry.ok,
          error,
        },
      });
    } catch (err) {
      this.logger.warn(`Falha ao registrar uso de IA: ${sanitizeError(err)}`);
    }
  }

  async getUsage(filters?: { providerId?: string; purpose?: string; limit?: number }) {
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const providers = await this.prisma.aiProvider.findMany({ select: { id: true, name: true, type: true, category: true, monthlyTokenLimit: true, monthlyCostLimit: true } });
    const summary: any[] = [];
    for (const p of providers) {
      if (filters?.providerId && p.id !== filters.providerId) continue;
      const agg = await this.prisma.aiUsageLog.aggregate({
        where: { providerId: p.id, createdAt: { gte: start } },
        _sum: { totalTokens: true, costUsd: true },
        _count: true,
      });
      const errors = await this.prisma.aiUsageLog.count({ where: { providerId: p.id, ok: false, createdAt: { gte: start } } });
      summary.push({
        providerId: p.id,
        providerName: p.name,
        type: p.type,
        category: p.category,
        calls: agg._count,
        errors,
        totalTokens: agg._sum.totalTokens ?? 0,
        costUsd: agg._sum.costUsd ?? 0,
        monthlyTokenLimit: p.monthlyTokenLimit ?? null,
        monthlyCostLimit: p.monthlyCostLimit ?? null,
      });
    }
    const logs = await this.prisma.aiUsageLog.findMany({
      where: {
        ...(filters?.providerId ? { providerId: filters.providerId } : {}),
        ...(filters?.purpose ? { purpose: filters.purpose } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(filters?.limit ?? 100, 300),
    });
    return { monthStart: start, summary, logs: logs.map((l) => this.serializeLog(l)) };
  }

  async getErrors(limit = 100) {
    const logs = await this.prisma.aiUsageLog.findMany({
      where: { ok: false },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 300),
    });
    return { errors: logs.map((l) => this.serializeLog(l)) };
  }

  private serializeLog(l: any) {
    return {
      id: l.id,
      providerId: l.providerId,
      providerName: l.providerName,
      providerType: l.providerType,
      purpose: l.purpose,
      model: l.model,
      promptTokens: l.promptTokens,
      completionTokens: l.completionTokens,
      totalTokens: l.totalTokens,
      costUsd: l.costUsd,
      latencyMs: l.latencyMs,
      ok: l.ok,
      error: l.error ? sanitizeError(l.error) : null,
      createdAt: l.createdAt,
    };
  }

  /** Visão geral para o painel. */
  async overview() {
    const [providers, tools, usage, errors] = await Promise.all([
      this.listProviders(),
      this.listTools(),
      this.getUsage({ limit: 50 }),
      this.getErrors(20),
    ]);
    const counts: Record<string, number> = {};
    for (const p of providers) counts[p.status] = (counts[p.status] ?? 0) + 1;
    return { providers, tools, usage, errors: errors.errors, statusCounts: counts };
  }
}
