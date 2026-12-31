import type { PrismaService } from '../prisma/prisma.service';
import type { AgentDefinition } from './agent-catalog';
import type { AgentAccessRequest, AgentGrant } from './agent-access-policy';
import type { AgentAuthorizationRepository } from './agent-authorization-gate';
import { TRIBUTAI_AGENT } from './agent-catalog';

/** Transitional Prisma persistence using existing Setting table, without schema changes.
 * Grants are stored individually; keys are opaque and contain no credentials.
 * Migrate to normalized tables before high-volume production usage.
 */
export class PrismaAgentRepository implements AgentAuthorizationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async resolveAgent(id: string): Promise<AgentDefinition | undefined> {
    const row = await this.prisma.setting.findUnique({ where: { key: `plugorai:agent:${id}` } });
    if (!row) return id === TRIBUTAI_AGENT.id ? TRIBUTAI_AGENT : undefined;
    const parsed = JSON.parse(row.value) as AgentDefinition;
    return parsed.id === id ? parsed : undefined;
  }

  async listAgents(): Promise<AgentDefinition[]> {
    const rows = await this.prisma.setting.findMany({ where: { key: { startsWith: 'plugorai:agent:' } } });
    const agents = rows.map((r) => JSON.parse(r.value) as AgentDefinition);
    if (!agents.some((a) => a.id === TRIBUTAI_AGENT.id)) agents.push(TRIBUTAI_AGENT);
    return agents;
  }

  async saveAgent(agent: AgentDefinition): Promise<void> {
    if (!/^[a-z][a-z0-9_-]{1,63}$/.test(agent.id)) throw new Error('Invalid agent ID');
    await this.prisma.setting.upsert({
      where: { key: `plugorai:agent:${agent.id}` },
      create: { key: `plugorai:agent:${agent.id}`, value: JSON.stringify(agent) },
      update: { value: JSON.stringify(agent) },
    });
  }

  async saveGrant(grant: AgentGrant): Promise<void> {
    if (!grant.principalId || !grant.orgId || !grant.agentId) throw new Error('Invalid grant');
    const key = `plugorai:grant:${grant.principalType}:${grant.orgId}:${grant.agentId}:${grant.principalId}`;
    await this.prisma.setting.upsert({ where: { key }, create: { key, value: JSON.stringify(grant) }, update: { value: JSON.stringify(grant) } });
  }

  async getGrants(request: AgentAccessRequest): Promise<readonly AgentGrant[]> {
    const key = `plugorai:grant:${request.principalType}:${request.orgId}:${request.agentId}:${request.principalId}`;
    const row = await this.prisma.setting.findUnique({ where: { key } });
    return row ? [JSON.parse(row.value) as AgentGrant] : [];
  }

  async assertPrincipalOrganization(request: AgentAccessRequest): Promise<void> {
    if (request.principalType === 'user') {
      const membership = await this.prisma.membership.findFirst({
        where: { userId: request.principalId, orgId: request.orgId, active: true, org: { status: 'active' } },
      });
      if (!membership) throw new Error('Access denied');
      return;
    }
    // Application identity requires separate credential validation and organization binding.
    // Until that adapter exists, deny all application principals.
    throw new Error('Application authentication not enabled');
  }
}
