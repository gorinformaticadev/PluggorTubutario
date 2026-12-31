import { Body, Controller, Delete, Get, Header, Param, Post, Query, Req, UnauthorizedException, ForbiddenException, BadRequestException, UseGuards } from '@nestjs/common';
import { IsArray, IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RagService } from '../rag/rag.service';
import { LlmService } from '../llm/llm.service';
import { PrivacyService } from '../privacy/privacy.service';
import { PrismaAgentRepository } from './prisma-agent-repository';
import { AgentAuthorizationGate } from './agent-authorization-gate';
import { createAgentKnowledgeStore, type AgentKnowledgeStore } from './agent-knowledge-storage';
import { PlugorAiEngine } from './plugorai-engine';
import { ScopedAgentConversations, type AgentConversationScope } from './scoped-agent-conversations';
import { ScopedAgentMemories, type AgentMemoryType } from './scoped-agent-memories';
import { createAgentToolGateway } from './agent-tool-registry';
import type { AgentDefinition } from './agent-catalog';
import type { AgentAction } from './agent-access-policy';

class AgentChatDto {
  @IsString() @MinLength(1) @MaxLength(8000) question!: string;
  @IsString() @MinLength(1) @MaxLength(100) orgId!: string;
  @IsOptional() @IsBoolean() allowWebSearch?: boolean;
  @IsOptional() @IsBoolean() allowTools?: boolean;
  @IsOptional() @IsString() @MaxLength(100) conversationId?: string;
}
class AgentUpsertDto {
  @IsString() @MinLength(2) @MaxLength(64) id!: string;
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsString() @MaxLength(1000) description!: string;
  @IsBoolean() enabled!: boolean;
  @IsArray() @IsString({ each: true }) knowledgeScopes!: string[];
  @IsArray() @IsString({ each: true }) allowedTools!: string[];
  @IsBoolean() allowWebSearch!: boolean;
  @IsBoolean() requireCitations!: boolean;
}
class GrantDto {
  @IsString() @MinLength(1) @MaxLength(100) orgId!: string;
  @IsString() @MinLength(1) @MaxLength(100) userId!: string;
  @IsArray() @IsString({ each: true }) actions!: string[];
  @IsBoolean() active!: boolean;
}
class DocumentGrantDto {
  @IsString() @MinLength(1) @MaxLength(100) orgId!: string;
  @IsString() @MinLength(1) @MaxLength(100) documentId!: string;
}
class AgentMemoryDto {
  @IsString() @IsIn(['user', 'organization']) scopeType!: AgentMemoryType;
  @IsOptional() @IsString() @MaxLength(120) title?: string;
  @IsString() @MinLength(1) @MaxLength(2000) content!: string;
}

@Controller('v1/agents')
@UseGuards(AuthGuard)
export class PlugorAiController {
  private readonly repository: PrismaAgentRepository;
  private readonly gate: AgentAuthorizationGate;
  private readonly knowledge: AgentKnowledgeStore;
  private readonly engine: PlugorAiEngine;
  private readonly conversations: ScopedAgentConversations;
  private readonly memories: ScopedAgentMemories;
  constructor(private readonly prisma: PrismaService, rag: RagService, llm: LlmService, private readonly privacy: PrivacyService) {
    this.repository = new PrismaAgentRepository(prisma);
    this.gate = new AgentAuthorizationGate(this.repository);
    this.knowledge = createAgentKnowledgeStore(prisma);
    this.engine = new PlugorAiEngine(this.gate, rag, llm, privacy, this.knowledge, createAgentToolGateway(prisma, rag, privacy));
    this.conversations = new ScopedAgentConversations(prisma);
    this.memories = new ScopedAgentMemories(prisma, privacy);
  }
  private userId(req: RequestLike): string {
    const id = String(req.user?.id ?? '');
    if (!id) throw new UnauthorizedException('Não autenticado.');
    return id;
  }
  private async assertAdmin(userId: string, orgId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, active: true } });
    if (user?.active && user.role === 'SUPER_ADMIN') {
      const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { status: true } });
      if (org?.status === 'active') return;
      throw new ForbiddenException('Organização indisponível.');
    }
    const membership = await this.prisma.membership.findFirst({ where: { userId, orgId, active: true, role: { in: ['ADMIN', 'SUPER_ADMIN'] }, org: { status: 'active' } } });
    if (!membership) throw new ForbiddenException('Administração não autorizada.');
  }
  private async authorizeChat(userId: string, orgId: string, agentId: string): Promise<AgentConversationScope> {
    const scope = { principalType: 'user' as const, principalId: userId, orgId, agentId };
    await this.gate.assertAllowed({ ...scope, action: 'chat' });
    return scope;
  }
  private async memoryContext(userId: string, scope: AgentConversationScope): Promise<string[]> {
    const now = new Date();
    const [personal, organizational] = await Promise.all([
      this.prisma.userMemory.findMany({
        where: {
          ownerUserId: userId,
          status: 'active',
          sensitivity: 'normal',
          deletedAt: null,
          OR: [{ originOrgId: null }, { originOrgId: scope.orgId }],
          AND: [
            { validFrom: { lte: now } },
            { OR: [{ validUntil: null }, { validUntil: { gte: now } }] },
            { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          ],
        },
        orderBy: [{ importance: 'desc' }, { updatedAt: 'desc' }],
        take: 5,
        select: { title: true, content: true },
      }),
      this.prisma.organizationMemory.findMany({
        where: { orgId: scope.orgId, status: 'active', deletedAt: null },
        orderBy: { updatedAt: 'desc' },
        take: 5,
        select: { title: true, content: true },
      }),
    ]);
    let remaining = 4000;
    const output: string[] = [];
    for (const [scope, rows] of [['Pessoal', personal], ['Organizacional', organizational]] as const) {
      for (const memory of rows) {
        if (remaining <= 0) break;
        const text = `${scope}: ${memory.title ? `${memory.title} - ` : ''}${memory.content}`.slice(0, Math.min(600, remaining));
        output.push(text);
        remaining -= text.length;
      }
    }
    return [...await this.memories.context(scope), ...output].slice(0, 10);
  }
  @Get(':orgId')
  @Header('Cache-Control', 'no-store')
  async list(@Param('orgId') orgId: string, @Req() req: RequestLike) {
    const userId = this.userId(req);
    await this.repository.assertPrincipalOrganization({ principalType: 'user', principalId: userId, orgId, agentId: '', action: 'chat' });
    const accessible: AgentDefinition[] = [];
    for (const agent of await this.repository.listAgents()) {
      if (await this.gate.hasAccess({ principalType: 'user', principalId: userId, orgId, agentId: agent.id, action: 'chat' })) {
        accessible.push(agent);
      }
    }
    return { agents: accessible };
  }
  @Get(':orgId/manage')
  @Header('Cache-Control', 'no-store')
  async management(@Param('orgId') orgId: string, @Req() req: RequestLike) {
    await this.assertAdmin(this.userId(req), orgId);
    const agents = await this.repository.listAgents();
    const [grants, documents, members, assignments] = await Promise.all([
      this.repository.listGrants(orgId),
      this.prisma.document.findMany({
        where: { status: 'ready', OR: [{ orgId: null }, { orgId }] },
        orderBy: { title: 'asc' },
        take: 500,
        select: { id: true, orgId: true, title: true },
      }),
      this.prisma.membership.findMany({
        where: { orgId, active: true, org: { status: 'active' }, user: { active: true } },
        orderBy: { userId: 'asc' },
        take: 500,
        select: { userId: true, role: true, user: { select: { phone: true } } },
      }),
      Promise.all(agents.map(async (agent) => ({
        agentId: agent.id,
        documents: await this.knowledge.listAssignments(agent.id, orgId),
      }))),
    ]);
    return { agents, grants, documents, members, assignments };
  }
  @Post(':agentId/chat')
  @Header('Cache-Control', 'no-store')
  async chat(@Param('agentId') agentId: string, @Body() dto: AgentChatDto, @Req() req: RequestLike) {
    const userId = this.userId(req);
    const scope = await this.authorizeChat(userId, dto.orgId, agentId);
    const maskedQuestion = this.privacy.mask(dto.question).masked.trim();
    if (!maskedQuestion) throw new BadRequestException('Informe uma pergunta.');
    const conversation = await this.conversations.open(scope, dto.conversationId, maskedQuestion);
    await this.conversations.addUserMessage(conversation.id, maskedQuestion);
    const memory = await this.memoryContext(userId, scope);
    const answer = await this.engine.answer({
      access: { ...scope, action: 'chat' },
      question: dto.question,
      allowWebSearch: dto.allowWebSearch === true,
      allowTools: dto.allowTools === true,
      history: conversation.history,
      memory,
    });
    await this.conversations.addAnswer(conversation.id, answer);
    return { ...answer, conversationId: conversation.id };
  }
  @Get(':agentId/conversations')
  @Header('Cache-Control', 'no-store')
  async listConversations(@Param('agentId') agentId: string, @Query('orgId') orgId: string, @Req() req: RequestLike) {
    const scope = await this.authorizeChat(this.userId(req), orgId, agentId);
    return { conversations: await this.conversations.list(scope) };
  }
  @Get(':agentId/conversations/:conversationId')
  @Header('Cache-Control', 'no-store')
  async readConversation(
    @Param('agentId') agentId: string,
    @Param('conversationId') conversationId: string,
    @Query('orgId') orgId: string,
    @Req() req: RequestLike,
  ) {
    const scope = await this.authorizeChat(this.userId(req), orgId, agentId);
    return this.conversations.read(scope, conversationId);
  }
  @Delete(':agentId/conversations/:conversationId')
  @Header('Cache-Control', 'no-store')
  async deleteConversation(
    @Param('agentId') agentId: string,
    @Param('conversationId') conversationId: string,
    @Query('orgId') orgId: string,
    @Req() req: RequestLike,
  ) {
    const userId = this.userId(req);
    const scope: AgentConversationScope = { principalType: 'user', principalId: userId, orgId, agentId };
    await this.repository.assertPrincipalOrganization({ ...scope, action: 'chat' });
    return { deleted: await this.conversations.delete(scope, conversationId) };
  }
  @Get(':agentId/memories')
  @Header('Cache-Control', 'no-store')
  async listMemories(@Param('agentId') agentId: string, @Query('orgId') orgId: string, @Req() req: RequestLike) {
    const scope = await this.authorizeChat(this.userId(req), orgId, agentId);
    return { memories: await this.memories.list(scope) };
  }
  @Post(':agentId/memories')
  @Header('Cache-Control', 'no-store')
  async createMemory(
    @Param('agentId') agentId: string,
    @Query('orgId') orgId: string,
    @Body() dto: AgentMemoryDto,
    @Req() req: RequestLike,
  ) {
    const userId = this.userId(req);
    const scope = await this.authorizeChat(userId, orgId, agentId);
    if (dto.scopeType === 'organization') await this.assertAdmin(userId, orgId);
    return { memory: await this.memories.create(scope, userId, dto) };
  }
  @Delete(':agentId/memories/:memoryId')
  @Header('Cache-Control', 'no-store')
  async deleteMemory(
    @Param('agentId') agentId: string,
    @Param('memoryId') memoryId: string,
    @Query('orgId') orgId: string,
    @Req() req: RequestLike,
  ) {
    const userId = this.userId(req);
    const scope = await this.authorizeChat(userId, orgId, agentId);
    const memory = await this.memories.get(scope, memoryId);
    if (memory.scopeType === 'organization') await this.assertAdmin(userId, orgId);
    return { deleted: await this.memories.delete(scope, memoryId, memory.scopeType) };
  }
  @Post(':orgId/manage')
  async saveAgent(@Param('orgId') orgId: string, @Body() dto: AgentUpsertDto, @Req() req: RequestLike) {
    const userId = this.userId(req);
    await this.assertAdmin(userId, orgId);
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, active: true } });
    if (!user?.active || user.role !== 'SUPER_ADMIN') throw new ForbiddenException('Somente administração da plataforma.');
    if (!/^[a-z][a-z0-9_-]{1,63}$/.test(dto.id)) throw new BadRequestException('ID inválido.');
    if (dto.allowedTools.length > 50 || dto.knowledgeScopes.length > 20) throw new BadRequestException('Limites excedidos.');
    await this.repository.saveAgent(dto);
    return { ok: true, id: dto.id };
  }
  @Post(':agentId/grants')
  async grant(@Param('agentId') agentId: string, @Body() dto: GrantDto, @Req() req: RequestLike) {
    await this.assertAdmin(this.userId(req), dto.orgId);
    const allowed: AgentAction[] = ['chat', 'read_knowledge', 'execute_tool', 'manage'];
    if (!dto.actions.every((action) => allowed.includes(action as AgentAction))) throw new BadRequestException('Ação inválida.');
    if (!(await this.repository.resolveAgent(agentId))) throw new BadRequestException('Agente inexistente.');
    const recipient = await this.prisma.membership.findFirst({ where: { userId: dto.userId, orgId: dto.orgId, active: true, org: { status: 'active' } } });
    if (!recipient) throw new BadRequestException('Usuário não pertence à organização.');
    await this.repository.saveGrant({ principalType: 'user', principalId: dto.userId, orgId: dto.orgId, agentId, actions: dto.actions as AgentAction[], active: dto.active });
    return { ok: true };
  }
  @Post(':agentId/knowledge')
  async allowDocument(@Param('agentId') agentId: string, @Body() dto: DocumentGrantDto, @Req() req: RequestLike) {
    await this.assertAdmin(this.userId(req), dto.orgId);
    if (!(await this.repository.resolveAgent(agentId))) throw new BadRequestException('Agente inexistente.');
    await this.knowledge.allowDocument(agentId, dto.orgId, dto.documentId);
    return { ok: true };
  }
}
