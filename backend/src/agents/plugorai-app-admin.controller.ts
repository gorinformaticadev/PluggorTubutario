import { Body, Controller, ForbiddenException, Header, Post, Req, UseGuards, BadRequestException } from '@nestjs/common';
import { IsArray, IsBoolean, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import type { RequestLike } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { PrismaApplicationCredentials } from './prisma-application-credentials';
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
  private readonly credentials: PrismaApplicationCredentials;
  private readonly agents: PrismaAgentRepository;
  constructor(private readonly prisma: PrismaService) {
    this.credentials = new PrismaApplicationCredentials(prisma);
    this.agents = new PrismaAgentRepository(prisma);
  }
  private async assertAdmin(req: RequestLike, orgId: string): Promise<void> {
    const userId = String(req.user?.id ?? '');
    if (!userId) throw new ForbiddenException('Acesso negado.');
    const member = await this.prisma.membership.findFirst({ where: { userId, orgId, active: true, role: { in: ['ADMIN', 'SUPER_ADMIN'] }, org: { status: 'active' } } });
    if (!member) throw new ForbiddenException('Acesso negado.');
  }

  @Post('issue')
  @Header('Cache-Control', 'no-store')
  async issue(@Body() dto: IssueDto, @Req() req: RequestLike) {
    await this.assertAdmin(req, dto.orgId);
    const expiry = new Date(dto.expiresAt);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(dto.expiresAt) || !Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now() || expiry.getTime() > Date.now() + 90 * 86400000) {
      throw new BadRequestException('Validade inválida (máximo 90 dias).');
    }
    // Token returned once; never logged or persisted in plaintext.
    return this.credentials.issue(dto.applicationId, dto.orgId, expiry);
  }

  @Post('revoke')
  async revoke(@Body() dto: RevokeDto, @Req() req: RequestLike) {
    await this.assertAdmin(req, dto.orgId);
    const row = await this.prisma.setting.findUnique({ where: { key: `plugorai:credential:${dto.credentialId}` } });
    if (!row) return { ok: false };
    let stored: { orgId?: string };
    try { stored = JSON.parse(row.value); } catch { throw new ForbiddenException('Acesso negado.'); }
    if (stored.orgId !== dto.orgId) throw new ForbiddenException('Acesso negado.');
    return { ok: await this.credentials.revoke(dto.credentialId) };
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
