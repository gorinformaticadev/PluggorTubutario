import type { AgentAccessRequest, AgentAction } from './agent-access-policy';
import type { AgentAuthorizationGate } from './agent-authorization-gate';

export interface AgentTool<I = unknown, O = unknown> {
  readonly name: string;
  readonly readOnly: true;
  readonly requiredActions?: readonly AgentAction[];
  validateInput(input: unknown): I;
  run(input: I, context: { orgId: string; principalId: string; agentId: string }): Promise<O>;
}

const MAX_ARGUMENT_BYTES = 16 * 1024;
const MAX_RESULT_BYTES = 64 * 1024;
const VALID_ACTIONS: readonly AgentAction[] = ['chat', 'read_knowledge', 'execute_tool', 'manage'];

/** Each tool must independently enforce organization scoping for its data queries. */
export class AgentToolGateway {
  private readonly tools = new Map<string, AgentTool>();

  constructor(private readonly authorization: AgentAuthorizationGate, tools: readonly AgentTool[]) {
    for (const tool of tools) {
      if (!/^[a-z][a-z0-9_]{1,63}$/.test(tool.name) || tool.readOnly !== true ||
          typeof tool.validateInput !== 'function' || this.tools.has(tool.name) ||
          (tool.requiredActions !== undefined && (!Array.isArray(tool.requiredActions) ||
            !tool.requiredActions.every((action) => VALID_ACTIONS.includes(action))))) {
        throw new Error('Invalid or duplicate read-only tool');
      }
      this.tools.set(tool.name, tool);
    }
  }

  async execute(input: { access: AgentAccessRequest; toolName: string; arguments: unknown }): Promise<unknown> {
    const { access, toolName } = input;
    if (access.action !== 'execute_tool' || access.tool !== toolName) throw new Error('Access denied');
    await this.authorization.assertAllowed(access);
    const tool = this.tools.get(toolName);
    if (!tool) throw new Error('Tool unavailable');
    // A tool can require additional grants. Recheck membership for each action,
    // rather than trusting an execute_tool grant to imply read_knowledge.
    for (const action of tool.requiredActions ?? []) {
      await this.authorization.assertAllowed({ ...access, action });
    }
    try {
      const serialized = JSON.stringify(input.arguments);
      if (typeof serialized !== 'string' || Buffer.byteLength(serialized, 'utf8') > MAX_ARGUMENT_BYTES) throw new Error('Invalid arguments');
      const validated = tool.validateInput(input.arguments);
      const result = await tool.run(validated, {
        orgId: access.orgId, principalId: access.principalId, agentId: access.agentId,
      });
      const output = JSON.stringify(result);
      if (typeof output !== 'string' || Buffer.byteLength(output, 'utf8') > MAX_RESULT_BYTES) throw new Error('Invalid result');
      return result;
    } catch {
      throw new Error('Tool execution failed');
    }
  }
}
