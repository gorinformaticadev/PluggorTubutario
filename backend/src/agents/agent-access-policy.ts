import type { AgentDefinition } from './agent-catalog';

export type AgentAction = 'chat' | 'read_knowledge' | 'execute_tool' | 'manage';
export interface AgentGrant {
  principalType: 'user' | 'application';
  principalId: string;
  orgId: string;
  agentId: string;
  actions: readonly AgentAction[];
  active: boolean;
}
export interface AgentAccessRequest {
  principalType: 'user' | 'application';
  principalId: string;
  orgId: string;
  agentId: string;
  action: AgentAction;
  tool?: string;
}

/** Pure, deny-by-default policy. Callers must authenticate the principal and
 * verify active organization membership before evaluating these grants.
 */
export function canAccessAgent(request: AgentAccessRequest, agent: AgentDefinition | undefined, grants: readonly AgentGrant[]): boolean {
  if (!agent?.enabled || !request.principalId || !request.orgId || !request.agentId) return false;
  if (agent.id !== request.agentId) return false;
  if (request.action === 'execute_tool' && (!request.tool || !agent.allowedTools.includes(request.tool))) return false;
  return grants.some((grant) => grant.active &&
    grant.principalType === request.principalType && grant.principalId === request.principalId &&
    grant.orgId === request.orgId && grant.agentId === request.agentId && grant.actions.includes(request.action));
}
