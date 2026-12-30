/* Foundation for bounded, read-only fiscal tool execution.
 * A planner must supply a validated plan; this runner does not let model text
 * select arbitrary functions or authorize fiscal mutations.
 */
export interface FiscalToolContext {
  userId: string;
  orgId: string | null;
  requestId: string;
}

export interface FiscalTool<Input = unknown, Output = unknown> {
  name: string;
  readOnly: true;
  execute(input: Input, context: FiscalToolContext): Promise<Output>;
}

export interface FiscalToolStep {
  tool: string;
  input: unknown;
}

export interface FiscalToolResult {
  tool: string;
  ok: boolean;
  output?: unknown;
  error?: string;
}

export interface FiscalExecution {
  requestId: string;
  results: FiscalToolResult[];
  completed: boolean;
}

export class FiscalToolOrchestrator {
  private readonly registry = new Map<string, FiscalTool>();
  constructor(tools: readonly FiscalTool[], private readonly maxSteps = 5) {
    if (!Number.isInteger(maxSteps) || maxSteps < 1 || maxSteps > 20) throw new Error('Invalid step limit');
    for (const tool of tools) {
      if (!/^[a-z][a-z0-9_]{0,63}$/.test(tool.name) || tool.readOnly !== true || this.registry.has(tool.name)) {
        throw new Error('Invalid, duplicate or non-read-only tool');
      }
      this.registry.set(tool.name, tool);
    }
  }

  async execute(plan: readonly FiscalToolStep[], context: FiscalToolContext): Promise<FiscalExecution> {
    if (!context.userId?.trim() || !context.requestId?.trim()) throw new Error('Authenticated user and request ID required');
    if (!Array.isArray(plan) || plan.length > this.maxSteps) throw new Error('Plan exceeds allowed steps');
    // Reject an unknown tool before performing any operation.
    for (const step of plan) {
      if (!step || typeof step.tool !== 'string' || !this.registry.has(step.tool)) throw new Error('Tool not allowed');
    }
    const results: FiscalToolResult[] = [];
    for (const step of plan) {
      try {
        const output = await this.registry.get(step.tool)!.execute(step.input, context);
        results.push({ tool: step.tool, ok: true, output });
      } catch {
        // Do not expose exception messages: they may contain tokens or fiscal data.
        results.push({ tool: step.tool, ok: false, error: 'Tool execution failed' });
        return { requestId: context.requestId, results, completed: false };
      }
    }
    return { requestId: context.requestId, results, completed: true };
  }
}
