import type { AgentDefinition } from './agent-catalog';
import { canAccessAgent, type AgentAccessRequest, type AgentGrant } from './agent-access-policy';

/** Integrators must implement authentication and active organization membership
 * checks against authoritative storage. Never trust orgId from request body alone.
 */
export interface AgentAuthorizationRepository {
  resolveAgent(id: string): Promise<AgentDefinition | undefined>;
  getGrants(request: AgentAccessRequest): Promise<readonly AgentGrant[]>;
  assertPrincipalOrganization(request: AgentAccessRequest): Promise<void>;
}

export class AgentAuthorizationGate {
  constructor(private readonly repository: AgentAuthorizationRepository) {}

  async assertAllowed(request: AgentAccessRequest): Promise<AgentDefinition> {
    if (!request.principalId?.trim() || !request.orgId?.trim()) throw new Error('Access denied');
    await this.repository.assertPrincipalOrganization(request);
    const agent = await this.repository.resolveAgent(request.agentId);
    const grants = await this.repository.getGrants(request);
    if (!canAccessAgent(request, agent, grants)) throw new Error('Access denied');
    return agent!;
  }

  async hasAccess(request: AgentAccessRequest): Promise<boolean> {
    try {
      await this.assertAllowed(request);
      return true;
    } catch (error) {
      if (error instanceof Error && error.message === 'Access denied') return false;
      throw error;
    }
  }
}
