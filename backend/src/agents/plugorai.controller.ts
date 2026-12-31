import { Body, Controller, Get, Header, Param, Post, Req, UnauthorizedException, ForbiddenException, BadRequestException, UseGuards } from '@nestjs/common';
import { IsArray, IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { RagService } from '../rag/rag.service';
import { LlmService } from '../llm/llm.service';
import { PrivacyService } from '../privacy/privacy.service';
import { PrismaAgentRepository } from './prisma-agent-repository';
import { AgentAuthorizationGate } from './agent-authorization-gate';
import { PlugorAiEngine } from './plugorai-engine';
import type { AgentDefinition } from './agent-catalog';
import type { AgentAction } from './agent-access-policy';

class AgentChatDto {
  @IsString() @MinLength(1) @MaxLength(8000) question!: string;
  @IsString() @MinLength(1) @MaxLength(100) orgId!: string;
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

@Controller('v1/agents')
@UseGuards(AuthGuard)
export class PlugorAiController {
  private readonly repository: PrismaAgentRepository;
  private readonly gate: AgentAuthorizationGate;
  private readonly engine: PlugorAiEngine;
  constructor(prisma: PrismaService, rag: RagService, llm: LlmService, privacy: PrivacyService) {
    this.prisma = prisma;
    this.repository = new PrismaAgentRepository(prisma);
    this.gate = new AgentAuthorizationGate(this.repository);
    this.engine = new PlugorAiEngine(this.gate, rag, llm, privacy);
  }
  private readonly prisma: PrismaService;

  private userId(req: RequestLike): string {
    const id = String(req.user?.id ?? '');
    if (!id) throw new UnauthorizedException('Não autenticado.');
    return id;
  }
  private async assertAdmin(userId: string, orgId: string): Promise<void> {
    const membership = await this.prisma.membership.findFirst({ where: { userId, orgId, active: true, role: { in: ['ADMIN', 'SUPER_ADMIN'] }, org: { status: 'active' } } });
    if (!membership) throw new ForbiddenException('Administração não autorizada.');
  }

  @Get(':orgId')
  @Header('Cache-Control', 'no-store')
  async list(@Param('orgId') orgId: string, @Req() req: RequestLike) {
    const userId = this.userId(req);
    await this.repository.assertPrincipalOrganization({ principalType: 'user', principalId: userId, orgId, agentId: '', action: 'chat' });
    const all = await this.repository.listAgents();
    const accessible: AgentDefinition[] = [];
    for (const agent of all) {
      try {
        await this.gate.assertAllowed({ principalType: 'user', principalId: userId, orgId, agentId: agent.id, action: 'chat' });
        accessible.push(agent);
      } catch { /* deny by default */ }
    }
    return { agents: accessible };
  }

  @Post(':agentId/chat')
  @Header('Cache-Control', 'no-store')
  async chat(@Param('agentId') agentId: string, @Body() dto: AgentChatDto, @Req() req: RequestLike) {
    return this.engine.answer({ access: { principalType: 'user', principalId: this.userId(req), orgId: dto.orgId, agentId, action: 'chat' }, question: dto.question });
  }

  @Post(':orgId/manage')
  async saveAgent(@Param('orgId') orgId: string, @Body() dto: AgentUpsertDto, @Req() req: RequestLike) {
    await this.assertAdmin(this.userId(req), orgId);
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
    await this.repository.saveGrant({ principalType: 'user', principalId: dto.userId, orgId: dto.orgId, agentId, actions: dto.actions as AgentAction[], active: dto.active });
    return { ok: true };
  }
}
