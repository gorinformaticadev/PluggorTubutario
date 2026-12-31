/** PlugorAi: domain-neutral agent configuration contracts.
 * Definitions are data; the engine must not depend on a specific business domain.
 */
export interface AgentDefinition {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  knowledgeScopes: readonly string[];
  allowedTools: readonly string[];
  allowWebSearch: boolean;
  requireCitations: boolean;
}

/** First built-in agent; production definitions should be persisted and versioned. */
export const TRIBUTAI_AGENT: AgentDefinition = Object.freeze({
  id: 'tributai',
  name: 'TributAi',
  description: 'Assistente especializado em tributacao brasileira.',
  enabled: true,
  knowledgeScopes: ['global', 'organization'],
  allowedTools: ['fiscal_evidence'],
  allowWebSearch: false,
  requireCitations: true,
});

export class AgentCatalog {
  private readonly agents: Map<string, AgentDefinition>;
  constructor(definitions: readonly AgentDefinition[] = [TRIBUTAI_AGENT]) {
    this.agents = new Map();
    for (const agent of definitions) {
      if (!/^[a-z][a-z0-9_-]{1,63}$/.test(agent.id) || this.agents.has(agent.id)) throw new Error('Invalid or duplicate agent ID');
      this.agents.set(agent.id, Object.freeze({ ...agent, knowledgeScopes: [...agent.knowledgeScopes], allowedTools: [...agent.allowedTools] }));
    }
  }
  get(id: string): AgentDefinition | undefined { return this.agents.get(id); }
  listEnabled(): AgentDefinition[] { return [...this.agents.values()].filter((a) => a.enabled); }
}
