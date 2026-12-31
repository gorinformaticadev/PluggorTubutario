import type { PrismaService } from '../prisma/prisma.service';
import type { AgentDefinition } from './agent-catalog';
import type { AgentAccessRequest, AgentGrant, AgentAction } from './agent-access-policy';
import type { AgentAuthorizationRepository } from './agent-authorization-gate';
import { TRIBUTAI_AGENT } from './agent-catalog';
import { NormalizedAgentRepository } from './normalized-agent-repository';

const AGENT_ID = /^[a-z][a-z0-9_-]{1,63}$/;
const ACTIONS: readonly AgentAction[] = ['chat', 'read_knowledge', 'execute_tool', 'manage'];

function parseAgent(raw: string): AgentDefinition | undefined {
  try {
    const a: unknown = JSON.parse(raw);
    if (!a || typeof a !== 'object' || Array.isArray(a)) return undefined;
    const v = a as Record<string, unknown>;
    if (typeof v.id !== 'string' || !AGENT_ID.test(v.id) || typeof v.name !== 'string' ||
        typeof v.description !== 'string' || typeof v.enabled !== 'boolean' ||
        typeof v.allowWebSearch !== 'boolean' || typeof v.requireCitations !== 'boolean' ||
        !Array.isArray(v.allowedTools) || !v.allowedTools.every((x) => typeof x === 'string') ||
        !Array.isArray(v.knowledgeScopes) || !v.knowledgeScopes.every((x) => typeof x === 'string')) return undefined;
    return v as unknown as AgentDefinition;
  } catch { return undefined; }
}

function parseGrant(raw: string, request: AgentAccessRequest): AgentGrant | undefined {
  try {
    const g: unknown = JSON.parse(raw);
    if (!g || typeof g !== 'object' || Array.isArray(g)) return undefined;
    const v = g as Record<string, unknown>;
    if (v.principalType !== request.principalType || v.principalId !== request.principalId ||
        v.orgId !== request.orgId || v.agentId !== request.agentId || typeof v.active !== 'boolean' ||
        !Array.isArray(v.actions) || !v.actions.every((a) => ACTIONS.includes(a))) return undefined;
    return v as unknown as AgentGrant;
  } catch { return undefined; }
}

/**
 * Default Setting adapter; normalized mode is opt-in only after migrations and backfill.
 * Never silently fall back to Setting when normalized mode fails: that could revive
 * revoked grants or expose stale agent configuration.
 */
export class PrismaAgentRepository implements AgentAuthorizationRepository {
  private readonly normalized: NormalizedAgentRepository | null;
  constructor(private readonly prisma: PrismaService, mode: 'setting' | 'normalized' = process.env.PLUGORAI_STORAGE_MODE === 'normalized' ? 'normalized' : 'setting') {
    this.normalized = mode === 'normalized' ? new NormalizedAgentRepository(prisma) : null;
  }

  async resolveAgent(id: string): Promise<AgentDefinition | undefined> {
    if (this.normalized) return this.normalized.resolveAgent(id);
    if (!AGENT_ID.test(id)) return undefined;
    const row = await this.prisma.setting.findUnique({ where: { key: `plugorai:agent:${id}` } });
    if (!row) return id === TRIBUTAI_AGENT.id ? TRIBUTAI_AGENT : undefined;
    const parsed = parseAgent(row.value);
    return parsed?.id === id ? parsed : undefined;
  }

  async listAgents(): Promise<AgentDefinition[]> {
    if (this.normalized) return this.normalized.listAgents();
    const rows = await this.prisma.setting.findMany({ where: { key: { startsWith: 'plugorai:agent:' } } });
    const agents = rows.map((r) => parseAgent(r.value)).filter((a): a is AgentDefinition => Boolean(a));
    if (!agents.some((a) => a.id === TRIBUTAI_AGENT.id)) agents.push(TRIBUTAI_AGENT);
    return agents;
  }

  async saveAgent(agent: AgentDefinition): Promise<void> {
    if (this.normalized) return this.normalized.saveAgent(agent);
    if (!parseAgent(JSON.stringify(agent))) throw new Error('Invalid agent');
    const key = `plugorai:agent:${agent.id}`;
    await this.prisma.setting.upsert({ where: { key }, create: { key, value: JSON.stringify(agent) }, update: { value: JSON.stringify(agent) } });
  }

  async saveGrant(grant: AgentGrant): Promise<void> {
    if (this.normalized) return this.normalized.saveGrant(grant);
    if (!grant.principalId || !grant.orgId || !grant.agentId ||
        !parseGrant(JSON.stringify(grant), { ...grant, action: 'chat' })) throw new Error('Invalid grant');
    const key = `plugorai:grant:${grant.principalType}:${grant.orgId}:${grant.agentId}:${grant.principalId}`;
    await this.prisma.setting.upsert({ where: { key }, create: { key, value: JSON.stringify(grant) }, update: { value: JSON.stringify(grant) } });
  }

  async getGrants(request: AgentAccessRequest): Promise<readonly AgentGrant[]> {
    if (this.normalized) return this.normalized.getGrants(request);
    const key = `plugorai:grant:${request.principalType}:${request.orgId}:${request.agentId}:${request.principalId}`;
    const row = await this.prisma.setting.findUnique({ where: { key } });
    const grant = row ? parseGrant(row.value, request) : undefined;
    return grant ? [grant] : [];
  }

  async assertPrincipalOrganization(request: AgentAccessRequest): Promise<void> {
    if (this.normalized) return this.normalized.assertPrincipalOrganization(request);
    if (request.principalType === 'user') {
      const membership = await this.prisma.membership.findFirst({
        where: { userId: request.principalId, orgId: request.orgId, active: true, org: { status: 'active' } },
      });
      if (!membership) throw new Error('Access denied');
      return;
    }
    throw new Error('Application authentication not enabled');
  }
}
