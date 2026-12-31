import type { AgentAccessRequest } from './agent-access-policy';
import type { AgentAuthorizationGate } from './agent-authorization-gate';

export interface AgentTool<I = unknown, O = unknown> {
  readonly name: string;
  readonly readOnly: true;
  run(input: I, context: { orgId: string; principalId: string; agentId: string }): Promise<O>;
}

/** Generic tool boundary. Authentication and membership are enforced by the gate.
 * Tools must independently scope their data queries to context.orgId.
 * This gateway intentionally does not expose write-capable tools.
 */
export class AgentToolGateway {
  private readonly tools = new Map<string, AgentTool>();

  constructor(private readonly authorization: AgentAuthorizationGate, tools: readonly AgentTool[]) {
    for (const tool of tools) {
      if (!/^[a-z][a-z0-9_]{1,63}$/.test(tool.name) || tool.readOnly !== true || this.tools.has(tool.name)) {
        throw new Error('Invalid or duplicate read-only tool');
      }
      this.tools.set(tool.name, tool);
    }
  }

  async execute(input: { access: AgentAccessRequest; toolName: string; arguments: unknown }): Promise<unknown> {
    const { access, toolName } = input;
    if (access.action !== 'execute_tool' || access.tool !== toolName) throw new Error('Access denied');
    // Never invoke a tool until organization membership, agent enablement,
    // agent allowlist, and the principal's explicit execute_tool grant pass.
    await this.authorization.assertAllowed(access);
    const tool = this.tools.get(toolName);
    if (!tool) throw new Error('Tool unavailable');
    try {
      return await tool.run(input.arguments, {
        orgId: access.orgId,
        principalId: access.principalId,
        agentId: access.agentId,
      });
    } catch {
      // Tool errors can contain credentials, document text, or PII.
      throw new Error('Tool execution failed');
    }
  }
}
