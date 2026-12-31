import type { RagService } from '../rag/rag.service';
import type { PrivacyService } from '../privacy/privacy.service';
import type { AgentKnowledgeStore } from './agent-knowledge-storage';
import type { AgentTool } from './agent-tool-gateway';

export interface KnowledgeSearchInput { query: string; limit: number }
export interface KnowledgeSearchResult { chunkId: string; title: string; excerpt: string; source: string | null }

/** Read-only knowledge skill. Requires both execution and knowledge-read grants. */
export class KnowledgeSearchTool implements AgentTool<KnowledgeSearchInput, KnowledgeSearchResult[]> {
  readonly name = 'knowledge_search';
  readonly readOnly = true;
  readonly requiredActions = ['read_knowledge'] as const;
  constructor(private readonly rag: RagService, private readonly knowledge: Pick<AgentKnowledgeStore, 'filterChunks'>, private readonly privacy: PrivacyService) {}

  validateInput(input: unknown): KnowledgeSearchInput {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid input');
    const value = input as Record<string, unknown>;
    if (typeof value.query !== 'string' || !value.query.trim() || value.query.length > 1000 ||
        typeof value.limit !== 'number' || !Number.isInteger(value.limit) || value.limit < 1 || value.limit > 6) {
      throw new Error('Invalid input');
    }
    return { query: value.query.trim(), limit: value.limit };
  }

  async run(input: KnowledgeSearchInput, context: { orgId: string; principalId: string; agentId: string }): Promise<KnowledgeSearchResult[]> {
    const query = this.privacy.mask(input.query).masked;
    const found = await this.rag.search(query, input.limit, [], { orgId: context.orgId, orgIds: [context.orgId] });
    const permitted = await this.knowledge.filterChunks(context.agentId, context.orgId, found.map((item) => item.chunkId));
    return found.filter((item) => permitted.has(item.chunkId)).slice(0, input.limit).map((item) => ({
      chunkId: item.chunkId,
      title: this.privacy.mask(item.documentTitle).masked,
      excerpt: this.privacy.mask(item.content.slice(0, 1200)).masked,
      source: item.source ? this.privacy.mask(item.source).masked : null,
    }));
  }
}
