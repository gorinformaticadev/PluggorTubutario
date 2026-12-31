import { Body, Controller, ForbiddenException, Get, Header, Post, Req, UseGuards, BadRequestException, Param } from '@nestjs/common';
import { IsArray, IsBoolean, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { createApplicationCredentialStore, type ApplicationCredentialStore } from './application-credential-storage';
import { PrismaAgentRepository } from './prisma-agent-repository';
import type { AgentAction } from './agent-access-policy';

class IssueDto {
  @IsString() @MinLength(1) @MaxLength(100) applicationId!: string;
  @IsString() @MinLength(1) @MaxLength(100) orgId!: string;
  @IsString() expiresAt!: string;
}
class RevokeDto {
  @IsString() @MinLength(1) @MaxLength(100) orgId!: string;
  @IsString() @MinLength(1) @MaxLength(100) credentialId!: string;
}
class AppGrantDto {
  @IsString() @MinLength(1) @MaxLength(100) orgId!: string;
  @IsString() @MinLength(1) @MaxLength(100) applicationId!: string;
  @IsString() @MinLength(1) @MaxLength(100) agentId!: string;
  @IsArray() @IsString({ each: true }) actions!: string[];
  @IsBoolean() active!: boolean;
}

@Controller('v1/applications')
@UseGuards(AuthGuard)
export class PlugorAiAppAdminController {
  private readonly credentials: ApplicationCredentialStore;
  private readonly agents: PrismaAgentRepository;
  constructor(private readonly prisma: PrismaService) {
    this.credentials = createApplicationCredentialStore(prisma);
    this.agents = new PrismaAgentRepository(prisma);
  }
  @Get(':orgId')
  @Header('Cache-Control', 'no-store')
  async list(@Param('orgId') orgId: string, @Req() req: RequestLike) {
    await this.assertAdmin(req, orgId);
    return { credentials: await this.credentials.list(orgId) };
  }
  private async assertAdmin(req: RequestLike, orgId: string): Promise<void> {
    const userId = String(req.user?.id ?? '');
    if (!userId) throw new ForbiddenException('Acesso negado.');
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, active: true } });
    if (user?.active && user.role === 'SUPER_ADMIN') {
      const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { status: true } });
      if (org?.status === 'active') return;
      throw new ForbiddenException('Acesso negado.');
    }
    const member = await this.prisma.membership.findFirst({ where: { userId, orgId, active: true, role: { in: ['ADMIN', 'SUPER_ADMIN'] }, org: { status: 'active' } } });
    if (!member) throw new ForbiddenException('Acesso negado.');
  }
  @Post('issue')
  @Header('Cache-Control', 'no-store')
  async issue(@Body() dto: IssueDto, @Req() req: RequestLike) {
    await this.assertAdmin(req, dto.orgId);
    const expiry = new Date(dto.expiresAt);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(dto.expiresAt) || !Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now() || expiry.getTime() > Date.now() + 90 * 86400000) throw new BadRequestException('Validade inválida (máximo 90 dias).');
    return this.credentials.issue(dto.applicationId, dto.orgId, expiry);
  }
  @Post('revoke')
  async revoke(@Body() dto: RevokeDto, @Req() req: RequestLike) {
    await this.assertAdmin(req, dto.orgId);
    return { ok: await this.credentials.revoke(dto.credentialId, dto.orgId) };
  }
  @Post('grants')
  async grant(@Body() dto: AppGrantDto, @Req() req: RequestLike) {
    await this.assertAdmin(req, dto.orgId);
    if (!(await this.agents.resolveAgent(dto.agentId))) throw new BadRequestException('Agente inexistente.');
    const actions: AgentAction[] = ['chat', 'read_knowledge', 'execute_tool', 'manage'];
    if (!dto.actions.every((action) => actions.includes(action as AgentAction))) throw new BadRequestException('Ação inválida.');
    await this.agents.saveGrant({ principalType: 'application', principalId: dto.applicationId, orgId: dto.orgId, agentId: dto.agentId, actions: dto.actions as AgentAction[], active: dto.active });
    return { ok: true };
  }
}
