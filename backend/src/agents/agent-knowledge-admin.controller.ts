import { BadRequestException, Body, Controller, ForbiddenException, Header, Param, Post, Req, UseGuards } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { createAgentKnowledgeStore, type AgentKnowledgeStore } from './agent-knowledge-storage';
import { PrismaAgentRepository } from './prisma-agent-repository';

class RevokeKnowledgeDto {
  @IsString() @MinLength(1) @MaxLength(100) orgId!: string;
  @IsString() @MinLength(1) @MaxLength(100) documentId!: string;
}

@Controller('v1/agent-knowledge')
@UseGuards(AuthGuard)
export class AgentKnowledgeAdminController {
  private readonly knowledge: AgentKnowledgeStore;
  private readonly agents: PrismaAgentRepository;
  constructor(private readonly prisma: PrismaService) {
    this.knowledge = createAgentKnowledgeStore(prisma);
    this.agents = new PrismaAgentRepository(prisma);
  }

  @Post(':agentId/revoke')
  @Header('Cache-Control', 'no-store')
  async revoke(@Param('agentId') agentId: string, @Body() dto: RevokeKnowledgeDto, @Req() req: RequestLike) {
    const userId = String(req.user?.id ?? '');
    if (!userId) throw new ForbiddenException('Acesso negado.');
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, active: true } });
    if (user?.active && user.role === 'SUPER_ADMIN') {
      const org = await this.prisma.organization.findUnique({ where: { id: dto.orgId }, select: { status: true } });
      if (org?.status !== 'active') throw new ForbiddenException('Acesso negado.');
      if (!(await this.agents.resolveAgent(agentId))) throw new BadRequestException('Agente inexistente.');
      await this.knowledge.revokeDocument(agentId, dto.orgId, dto.documentId);
      return { ok: true };
    }
    const member = await this.prisma.membership.findFirst({ where: { userId, orgId: dto.orgId, active: true, role: { in: ['ADMIN', 'SUPER_ADMIN'] }, org: { status: 'active' } } });
    if (!member) throw new ForbiddenException('Acesso negado.');
    if (!(await this.agents.resolveAgent(agentId))) throw new BadRequestException('Agente inexistente.');
    await this.knowledge.revokeDocument(agentId, dto.orgId, dto.documentId);
    return { ok: true };
  }
}
