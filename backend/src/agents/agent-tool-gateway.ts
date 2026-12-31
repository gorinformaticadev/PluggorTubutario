import type { AgentAccessRequest } from './agent-access-policy';
import type { AgentAuthorizationGate } from './agent-authorization-gate';

export interface AgentTool<I = unknown, O = unknown> {
  readonly name: string;
  readonly readOnly: true;
  validateInput(input: unknown): I;
  run(input: I, context: { orgId: string; principalId: string; agentId: string }): Promise<O>;
}

const MAX_ARGUMENT_BYTES = 16 * 1024;
const MAX_RESULT_BYTES = 64 * 1024;

/** Generic read-only execution boundary; each tool must enforce data scoping. */
export class AgentToolGateway {
  private readonly tools = new Map<string, AgentTool>();

  constructor(private readonly authorization: AgentAuthorizationGate, tools: readonly AgentTool[]) {
    for (const tool of tools) {
      if (!/^[a-z][a-z0-9_]{1,63}$/.test(tool.name) || tool.readOnly !== true ||
          typeof tool.validateInput !== 'function' || this.tools.has(tool.name)) {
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
      // Never expose tool errors, which may contain secrets or private records.
      throw new Error('Tool execution failed');
    }
  }
}
