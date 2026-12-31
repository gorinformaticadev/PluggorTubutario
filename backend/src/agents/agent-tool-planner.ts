import type { LlmService } from '../llm/llm.service';

export interface PlannedKnowledgeSearch {
  tool: 'knowledge_search';
  query: string;
}

export function parseAgentToolPlan(raw: string, allowedTools: readonly string[]): PlannedKnowledgeSearch[] {
  if (raw.length > 4000) throw new Error('Invalid agent tool plan');
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw new Error('Invalid agent tool plan');
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) throw new Error('Invalid agent tool plan');
  const plan = decoded as Record<string, unknown>;
  if (!Array.isArray(plan.steps) || plan.steps.length > 1) throw new Error('Invalid agent tool plan');
  if (plan.steps.length === 0) return [];
  const step: unknown = plan.steps[0];
  if (!step || typeof step !== 'object' || Array.isArray(step)) throw new Error('Invalid agent tool plan');
  const candidate = step as Record<string, unknown>;
  if (candidate.tool !== 'knowledge_search' || !allowedTools.includes('knowledge_search') ||
      typeof candidate.query !== 'string' || !candidate.query.trim() || candidate.query.length > 1000) {
    throw new Error('Invalid agent tool plan');
  }
  return [{ tool: 'knowledge_search', query: candidate.query.trim() }];
}

export class AgentToolPlanner {
  constructor(private readonly llm: LlmService) {}

  async plan(question: string, allowedTools: readonly string[]): Promise<PlannedKnowledgeSearch[]> {
    const available = allowedTools.includes('knowledge_search') ? ['knowledge_search'] : [];
    const response = await this.llm.chat([
      {
        role: 'system',
        content: [
          'Crie um plano de até uma ferramenta de leitura para responder à pergunta.',
          'A única ferramenta disponível é knowledge_search, quando listada.',
          'Não invente ferramentas, não solicite escrita nem alteração de dados.',
          'Retorne somente JSON no formato {"steps":[]} ou {"steps":[{"tool":"knowledge_search","query":"..."}]}.',
          'Use uma busca somente quando ela ajudar a responder; use a pergunta original sem adicionar fatos.',
          `Ferramentas autorizadas pelo agente: ${JSON.stringify(available)}.`,
        ].join(' '),
      },
      { role: 'user', content: question },
    ], { purpose: 'chat_base' });
    return parseAgentToolPlan(response, available);
  }
}
