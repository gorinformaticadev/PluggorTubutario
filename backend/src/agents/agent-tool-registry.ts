import type { PrismaService } from '../prisma/prisma.service';
import type { RagService } from '../rag/rag.service';
import type { PrivacyService } from '../privacy/privacy.service';
import { PrismaAgentRepository } from './prisma-agent-repository';
import { AgentAuthorizationGate } from './agent-authorization-gate';
import { createAgentKnowledgeStore } from './agent-knowledge-storage';
import { KnowledgeSearchTool } from './knowledge-search-tool';
import { AgentToolGateway } from './agent-tool-gateway';

export function createAgentToolGateway(
  prisma: PrismaService,
  rag: RagService,
  privacy: PrivacyService,
): AgentToolGateway {
  const repository = new PrismaAgentRepository(prisma);
  const authorization = new AgentAuthorizationGate(repository);
  const knowledge = createAgentKnowledgeStore(prisma);
  return new AgentToolGateway(authorization, [
    new KnowledgeSearchTool(rag, knowledge, privacy),
  ]);
}
