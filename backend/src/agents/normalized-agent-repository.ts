import type { PrismaService } from '../prisma/prisma.service';
import type { AgentDefinition } from './agent-catalog';
import type { AgentAccessRequest, AgentGrant, AgentAction } from './agent-access-policy';
import type { AgentAuthorizationRepository } from './agent-authorization-gate';
import { TRIBUTAI_AGENT } from './agent-catalog';
import { randomUUID } from 'node:crypto';

const idPattern = /^[a-z][a-z0-9_-]{1,63}$/;
const actions: readonly AgentAction[] = ['chat', 'read_knowledge', 'execute_tool', 'manage'];

type AgentRow = { id: string; name: string; description: string; enabled: boolean | number; knowledgeScopes: string; allowedTools: string; allowWebSearch: boolean | number; requireCitations: boolean | number };
type GrantRow = { principalType: string; principalId: string; orgId: string; agentId: string; actions: string; active: boolean | number };

function parseStringArray(raw: string): string[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((v) => typeof v === 'string') ? parsed : null;
  } catch { return null; }
}

function toAgent(row: AgentRow): AgentDefinition | undefined {
  const scopes = parseStringArray(row.knowledgeScopes);
  const tools = parseStringArray(row.allowedTools);
  if (!idPattern.test(row.id) || !scopes || !tools) return undefined;
  return { id: row.id, name: row.name, description: row.description, enabled: Boolean(row.enabled), knowledgeScopes: scopes, allowedTools: tools, allowWebSearch: Boolean(row.allowWebSearch), requireCitations: Boolean(row.requireCitations) };
}

/** Normalized storage adapter; enable only after migrations and backfill succeed. */
export class NormalizedAgentRepository implements AgentAuthorizationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async resolveAgent(id: string): Promise<AgentDefinition | undefined> {
    if (!idPattern.test(id)) return undefined;
    const rows = await this.prisma.$queryRaw<AgentRow[]>`SELECT * FROM "PlugorAgent" WHERE "id" = ${id} LIMIT 1`;
    if (!rows.length) return id === TRIBUTAI_AGENT.id ? TRIBUTAI_AGENT : undefined;
    return toAgent(rows[0]);
  }

  async listAgents(): Promise<AgentDefinition[]> {
    const rows = await this.prisma.$queryRaw<AgentRow[]>`SELECT * FROM "PlugorAgent"`;
    const agents = rows.map(toAgent).filter((a): a is AgentDefinition => Boolean(a));
    if (!agents.some((a) => a.id === TRIBUTAI_AGENT.id)) agents.push(TRIBUTAI_AGENT);
    return agents;
  }

  async saveAgent(agent: AgentDefinition): Promise<void> {
    if (!idPattern.test(agent.id) || !agent.name || !Array.isArray(agent.allowedTools) || !Array.isArray(agent.knowledgeScopes)) throw new Error('Invalid agent');
    await this.prisma.$executeRaw`INSERT INTO "PlugorAgent" ("id", "name", "description", "enabled", "knowledgeScopes", "allowedTools", "allowWebSearch", "requireCitations") VALUES (${agent.id}, ${agent.name}, ${agent.description}, ${agent.enabled}, ${JSON.stringify(agent.knowledgeScopes)}, ${JSON.stringify(agent.allowedTools)}, ${agent.allowWebSearch}, ${agent.requireCitations}) ON CONFLICT ("id") DO UPDATE SET "name" = EXCLUDED."name", "description" = EXCLUDED."description", "enabled" = EXCLUDED."enabled", "knowledgeScopes" = EXCLUDED."knowledgeScopes", "allowedTools" = EXCLUDED."allowedTools", "allowWebSearch" = EXCLUDED."allowWebSearch", "requireCitations" = EXCLUDED."requireCitations"`;
  }

  async saveGrant(grant: AgentGrant): Promise<void> {
    if (!grant.principalId || !grant.orgId || !idPattern.test(grant.agentId) || !['user', 'application'].includes(grant.principalType) || !grant.actions.every((a) => actions.includes(a))) throw new Error('Invalid grant');
    await this.prisma.$executeRaw`INSERT INTO "PlugorAgentGrant" ("id", "principalType", "principalId", "orgId", "agentId", "actions", "active") VALUES (${randomUUID()}, ${grant.principalType}, ${grant.principalId}, ${grant.orgId}, ${grant.agentId}, ${JSON.stringify(grant.actions)}, ${grant.active}) ON CONFLICT ("principalType", "principalId", "orgId", "agentId") DO UPDATE SET "actions" = EXCLUDED."actions", "active" = EXCLUDED."active"`;
  }

  async getGrants(request: AgentAccessRequest): Promise<readonly AgentGrant[]> {
    const rows = await this.prisma.$queryRaw<GrantRow[]>`SELECT * FROM "PlugorAgentGrant" WHERE "principalType" = ${request.principalType} AND "principalId" = ${request.principalId} AND "orgId" = ${request.orgId} AND "agentId" = ${request.agentId} LIMIT 1`;
    return rows.flatMap((row) => {
      const parsed = parseStringArray(row.actions);
      if (!parsed || !parsed.every((action) => actions.includes(action as AgentAction)) || row.principalType !== request.principalType || row.principalId !== request.principalId || row.orgId !== request.orgId || row.agentId !== request.agentId) return [];
      return [{ principalType: request.principalType, principalId: request.principalId, orgId: request.orgId, agentId: request.agentId, actions: parsed as AgentAction[], active: Boolean(row.active) }];
    });
  }

  async listGrants(orgId: string): Promise<AgentGrant[]> {
    if (!orgId) throw new Error('Invalid organization');
    const rows = await this.prisma.$queryRaw<GrantRow[]>`SELECT * FROM "PlugorAgentGrant" WHERE "orgId" = ${orgId}`;
    return rows.flatMap((row) => {
      const parsed = parseStringArray(row.actions);
      if ((row.principalType !== 'user' && row.principalType !== 'application') ||
          !row.principalId || row.orgId !== orgId || !idPattern.test(row.agentId) ||
          !parsed || !parsed.every((action) => actions.includes(action as AgentAction))) return [];
      return [{
        principalType: row.principalType,
        principalId: row.principalId,
        orgId: row.orgId,
        agentId: row.agentId,
        actions: parsed as AgentAction[],
        active: Boolean(row.active),
      }];
    });
  }

  async assertPrincipalOrganization(request: AgentAccessRequest): Promise<void> {
    if (request.principalType !== 'user') throw new Error('Application credential validation required');
    const member = await this.prisma.membership.findFirst({ where: { userId: request.principalId, orgId: request.orgId, active: true, org: { status: 'active' } } });
    if (!member) throw new Error('Access denied');
  }
}
