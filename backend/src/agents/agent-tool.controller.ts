import { Body, Controller, ForbiddenException, Header, Param, Post, Req, UseGuards } from '@nestjs/common';
import { IsInt, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RagService } from '../rag/rag.service';
import { PrivacyService } from '../privacy/privacy.service';
import { PrismaAgentRepository } from './prisma-agent-repository';
import { AgentAuthorizationGate } from './agent-authorization-gate';
import { AgentKnowledgeAccess } from './agent-knowledge-access';
import { AgentToolGateway } from './agent-tool-gateway';
import { KnowledgeSearchTool } from './knowledge-search-tool';

class KnowledgeSearchDto {
  @IsString() @MinLength(1) @MaxLength(100) orgId!: string;
  @IsString() @MinLength(1) @MaxLength(1000) query!: string;
  @IsInt() @Min(1) @Max(6) limit!: number;
}

@Controller('v1/agent-tools')
@UseGuards(AuthGuard)
export class AgentToolController {
  private readonly gateway: AgentToolGateway;
  constructor(prisma: PrismaService, rag: RagService, privacy: PrivacyService) {
    const repository = new PrismaAgentRepository(prisma);
    const gate = new AgentAuthorizationGate(repository);
    const knowledge = new AgentKnowledgeAccess(prisma);
    this.gateway = new AgentToolGateway(gate, [new KnowledgeSearchTool(rag, knowledge, privacy)]);
  }

  @Post(':agentId/knowledge-search')
  @Header('Cache-Control', 'no-store')
  async search(@Param('agentId') agentId: string, @Body() dto: KnowledgeSearchDto, @Req() req: RequestLike) {
    const principalId = String(req.user?.id ?? '');
    if (!principalId) throw new ForbiddenException('Acesso negado.');
    try {
      const results = await this.gateway.execute({
        access: { principalType: 'user', principalId, orgId: dto.orgId, agentId, action: 'execute_tool', tool: 'knowledge_search' },
        toolName: 'knowledge_search',
        arguments: { query: dto.query, limit: dto.limit },
      });
      return { results };
    } catch {
      throw new ForbiddenException('Operação não autorizada ou indisponível.');
    }
  }
}
