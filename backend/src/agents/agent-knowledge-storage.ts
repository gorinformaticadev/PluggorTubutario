import type { PrismaService } from '../prisma/prisma.service';
import { AgentKnowledgeAccess } from './agent-knowledge-access';
import { NormalizedAgentKnowledgeAccess } from './normalized-agent-knowledge-access';

export interface AgentKnowledgeStore {
  allowDocument(agentId: string, orgId: string, documentId: string): Promise<void>;
  revokeDocument(agentId: string, orgId: string, documentId: string): Promise<void>;
  listAssignments(agentId: string, orgId: string): Promise<{ documentId: string; enabled: boolean }[]>;
  filterChunks(agentId: string, orgId: string, chunkIds: readonly string[]): Promise<Set<string>>;
}

/** Fail closed: normalized mode never reads legacy Setting assignments. */
export function createAgentKnowledgeStore(prisma: PrismaService): AgentKnowledgeStore {
  const mode = process.env.PLUGORAI_STORAGE_MODE ?? 'setting';
  if (mode === 'normalized') return new NormalizedAgentKnowledgeAccess(prisma);
  if (mode === 'setting') return new AgentKnowledgeAccess(prisma);
  throw new Error('Invalid PLUGORAI_STORAGE_MODE');
}
