import { Body, Controller, Delete, ForbiddenException, Get, Header, Post, Req, UseGuards, BadRequestException, Param } from '@nestjs/common';
import { IsArray, IsBoolean, IsInt, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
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
class ApplicationQuotaDto {
  @IsString() @MinLength(1) @MaxLength(100) orgId!: string;
  @IsString() @MinLength(1) @MaxLength(100) applicationId!: string;
  @IsInt() @Min(1) @Max(100000) requestsPerMinute!: number;
  @IsInt() @Min(1) @Max(10000000) requestsPerDay!: number;
}
class DeleteApplicationQuotaDto {
  @IsString() @MinLength(1) @MaxLength(100) orgId!: string;
  @IsString() @MinLength(1) @MaxLength(100) applicationId!: string;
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
    const [credentials, quotas] = await Promise.all([
      this.credentials.list(orgId),
      this.prisma.plugorApplicationQuota.findMany({
        where: { orgId },
        select: { applicationId: true, requestsPerMinute: true, requestsPerDay: true, updatedAt: true },
        orderBy: { applicationId: 'asc' },
      }),
    ]);
    return { credentials, quotas };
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
  @Post('quotas')
  async saveQuota(@Body() dto: ApplicationQuotaDto, @Req() req: RequestLike) {
    await this.assertAdmin(req, dto.orgId);
    return this.prisma.plugorApplicationQuota.upsert({
      where: { orgId_applicationId: { orgId: dto.orgId, applicationId: dto.applicationId } },
      create: {
        orgId: dto.orgId,
        applicationId: dto.applicationId,
        requestsPerMinute: dto.requestsPerMinute,
        requestsPerDay: dto.requestsPerDay,
      },
      update: {
        requestsPerMinute: dto.requestsPerMinute,
        requestsPerDay: dto.requestsPerDay,
      },
      select: { applicationId: true, requestsPerMinute: true, requestsPerDay: true, updatedAt: true },
    });
  }
  @Delete('quotas')
  async deleteQuota(@Body() dto: DeleteApplicationQuotaDto, @Req() req: RequestLike) {
    await this.assertAdmin(req, dto.orgId);
    const result = await this.prisma.plugorApplicationQuota.deleteMany({
      where: { orgId: dto.orgId, applicationId: dto.applicationId },
    });
    return { ok: result.count > 0 };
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
