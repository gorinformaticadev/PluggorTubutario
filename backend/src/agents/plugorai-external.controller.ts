import { Body, Controller, Header, Headers, HttpException, HttpStatus, Param, Post } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { RagService } from '../rag/rag.service';
import { LlmService } from '../llm/llm.service';
import { PrivacyService } from '../privacy/privacy.service';
import { createApplicationCredentialStore, type ApplicationCredentialStore } from './application-credential-storage';
import { PrismaAgentRepository } from './prisma-agent-repository';
import { AgentAuthorizationGate } from './agent-authorization-gate';
import { createAgentKnowledgeStore, type AgentKnowledgeStore } from './agent-knowledge-storage';
import { PlugorAiEngine } from './plugorai-engine';
import { AgentUsageAudit, type AgentUsageOutcome } from './agent-usage-audit';
import { DistributedUsageLimiter, UsageLimitExceeded } from './distributed-usage-limiter';
import { ScopedAgentConversations } from './scoped-agent-conversations';
import { ScopedAgentMemories } from './scoped-agent-memories';
import { createAgentToolGateway } from './agent-tool-registry';

class ExternalChatDto {
  @IsString() @MinLength(1) @MaxLength(8000) question!: string;
  @IsOptional() @IsBoolean() allowWebSearch?: boolean;
  @IsOptional() @IsBoolean() allowTools?: boolean;
  @IsOptional() @IsString() @MaxLength(100) conversationId?: string;
}

/** External API uses application credentials, not user sessions. */
@Controller('v1/external/agents')
export class PlugorAiExternalController {
  private readonly credentials: ApplicationCredentialStore;
  private readonly repository: PrismaAgentRepository;
  private readonly knowledge: AgentKnowledgeStore;
  private readonly audit: AgentUsageAudit;
  private readonly limiter: DistributedUsageLimiter;
  private readonly conversations: ScopedAgentConversations;
  private readonly memories: ScopedAgentMemories;
  constructor(private readonly prisma: PrismaService, private readonly rag: RagService, private readonly llm: LlmService, private readonly privacy: PrivacyService) {
    this.credentials = createApplicationCredentialStore(prisma);
    this.repository = new PrismaAgentRepository(prisma);
    this.knowledge = createAgentKnowledgeStore(prisma);
    this.audit = new AgentUsageAudit(prisma);
    this.limiter = new DistributedUsageLimiter(prisma);
    this.conversations = new ScopedAgentConversations(prisma);
    this.memories = new ScopedAgentMemories(prisma, privacy);
  }

  @Post(':agentId/chat')
  @Header('Cache-Control', 'no-store')
  async chat(@Param('agentId') agentId: string, @Body() dto: ExternalChatDto, @Headers('authorization') authorization?: string) {
    const match = /^Bearer (pai_[a-f0-9]{24}\.[a-f0-9]{64})$/i.exec(authorization ?? '');
    if (!match) throw new HttpException('Credencial inválida.', HttpStatus.UNAUTHORIZED);
    const identity = await this.credentials.authenticate(match[1]);
    if (!identity) throw new HttpException('Credencial inválida.', HttpStatus.UNAUTHORIZED);
    const gate = new AgentAuthorizationGate({
      resolveAgent: (id) => this.repository.resolveAgent(id),
      getGrants: (request) => this.repository.getGrants(request),
      assertPrincipalOrganization: async (request) => {
        if (request.principalType !== 'application' || request.principalId !== identity.applicationId || request.orgId !== identity.orgId) throw new Error('Access denied');
      },
    });
    const engine = new PlugorAiEngine(
      gate,
      this.rag,
      this.llm,
      this.privacy,
      this.knowledge,
      createAgentToolGateway(this.prisma, this.rag, this.privacy),
    );
    const scope = {
      principalType: 'application' as const,
      principalId: identity.applicationId,
      orgId: identity.orgId,
      agentId,
    };
    let outcome: AgentUsageOutcome = 'failed';
    try {
      await gate.assertAllowed({ ...scope, action: 'chat' });
      const quota = await this.prisma.plugorApplicationQuota.findUnique({
        where: { orgId_applicationId: { orgId: identity.orgId, applicationId: identity.applicationId } },
        select: { requestsPerMinute: true, requestsPerDay: true },
      });
      await this.limiter.consume(
        `${identity.orgId}:${identity.applicationId}`,
        new Date(),
        quota ? { perMinute: quota.requestsPerMinute, perDay: quota.requestsPerDay } : undefined,
      );
      const maskedQuestion = this.privacy.mask(dto.question).masked.trim();
      if (!maskedQuestion) throw new HttpException('Informe uma pergunta.', HttpStatus.BAD_REQUEST);
      const conversation = await this.conversations.open(scope, dto.conversationId, maskedQuestion);
      await this.conversations.addUserMessage(conversation.id, maskedQuestion);
      const response = await engine.answer({
        access: { ...scope, action: 'chat' },
        question: dto.question,
        allowWebSearch: dto.allowWebSearch === true,
        allowTools: dto.allowTools === true,
        history: conversation.history,
        memory: await this.memories.context(scope),
      });
      await this.conversations.addAnswer(conversation.id, response);
      outcome = response.status;
      return { ...response, conversationId: conversation.id };
    } catch (error) {
      if (error instanceof UsageLimitExceeded) {
        outcome = 'rate_limited';
        throw new HttpException(
          { message: 'Limite de uso excedido.', retryAfterSeconds: error.retryAfterSeconds },
          HttpStatus.TOO_MANY_REQUESTS,
          { cause: error },
        );
      }
      outcome = error instanceof Error && error.message === 'Access denied' ? 'denied' : 'failed';
      if (outcome === 'denied') throw new HttpException('Acesso negado.', HttpStatus.FORBIDDEN);
      throw error;
    } finally {
      await this.audit.record({ orgId: identity.orgId, agentId, applicationId: identity.applicationId, outcome });
    }
  }
}
