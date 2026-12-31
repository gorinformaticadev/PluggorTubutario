import { Body, Controller, Header, Headers, HttpException, HttpStatus, Param, Post } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { RagService } from '../rag/rag.service';
import { LlmService } from '../llm/llm.service';
import { PrivacyService } from '../privacy/privacy.service';
import { PrismaApplicationCredentials } from './prisma-application-credentials';
import { PrismaAgentRepository } from './prisma-agent-repository';
import { AgentAuthorizationGate } from './agent-authorization-gate';
import { AgentKnowledgeAccess } from './agent-knowledge-access';
import { PlugorAiEngine } from './plugorai-engine';
import { AgentUsageAudit, type AgentUsageOutcome } from './agent-usage-audit';

class ExternalChatDto {
  @IsString() @MinLength(1) @MaxLength(8000) question!: string;
}

/** External API uses application credentials, not user sessions.
 * Distributed rate limiting is still required before multi-instance deployment.
 */
@Controller('v1/external/agents')
export class PlugorAiExternalController {
  private readonly credentials: PrismaApplicationCredentials;
  private readonly repository: PrismaAgentRepository;
  private readonly knowledge: AgentKnowledgeAccess;
  private readonly audit: AgentUsageAudit;
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  constructor(private readonly prisma: PrismaService, private readonly rag: RagService, private readonly llm: LlmService, private readonly privacy: PrivacyService) {
    this.credentials = new PrismaApplicationCredentials(prisma);
    this.repository = new PrismaAgentRepository(prisma);
    this.knowledge = new AgentKnowledgeAccess(prisma);
    this.audit = new AgentUsageAudit(prisma);
  }

  private limit(id: string): void {
    const now = Date.now();
    if (this.hits.size > 10000) this.hits.clear();
    const entry = this.hits.get(id);
    const next = !entry || entry.resetAt <= now ? { count: 1, resetAt: now + 60000 } : { count: entry.count + 1, resetAt: entry.resetAt };
    this.hits.set(id, next);
    if (next.count > 30) throw new HttpException('Limite de requisições excedido.', HttpStatus.TOO_MANY_REQUESTS);
  }

  @Post(':agentId/chat')
  @Header('Cache-Control', 'no-store')
  async chat(@Param('agentId') agentId: string, @Body() dto: ExternalChatDto, @Headers('authorization') authorization?: string) {
    const match = /^Bearer (pai_[a-f0-9]{24}\.[a-f0-9]{64})$/i.exec(authorization ?? '');
    if (!match) throw new HttpException('Credencial inválida.', HttpStatus.UNAUTHORIZED);
    const identity = await this.credentials.authenticate(match[1]);
    if (!identity) throw new HttpException('Credencial inválida.', HttpStatus.UNAUTHORIZED);
    this.limit(identity.credentialId);
    const gate = new AgentAuthorizationGate({
      resolveAgent: (id) => this.repository.resolveAgent(id),
      getGrants: (request) => this.repository.getGrants(request),
      assertPrincipalOrganization: async (request) => {
        if (request.principalType !== 'application' || request.principalId !== identity.applicationId || request.orgId !== identity.orgId) {
          throw new Error('Access denied');
        }
      },
    });
    const engine = new PlugorAiEngine(gate, this.rag, this.llm, this.privacy, this.knowledge);
    let outcome: AgentUsageOutcome = 'failed';
    try {
      const response = await engine.answer({
        access: { principalType: 'application', principalId: identity.applicationId, orgId: identity.orgId, agentId, action: 'chat' },
        question: dto.question,
      });
      outcome = response.status;
      return response;
    } catch (error) {
      outcome = error instanceof Error && error.message === 'Access denied' ? 'denied' : 'failed';
      if (outcome === 'denied') throw new HttpException('Acesso negado.', HttpStatus.FORBIDDEN);
      throw error;
    } finally {
      // Audit failures fail closed: do not silently report an unaudited successful call.
      await this.audit.record({ orgId: identity.orgId, agentId, applicationId: identity.applicationId, outcome });
    }
  }
}
