import { Controller, Get, Query, UseGuards, Req, ForbiddenException, Inject, forwardRef } from '@nestjs/common';
import { AuditService } from './audit.service';
import { AuthGuard } from '../auth/auth.guard';
import { OrganizationsService } from '../organizations/organizations.service';
import type { RequestLike } from '../auth/auth.types';

@Controller('audit')
@UseGuards(AuthGuard)
export class AuditController {
  constructor(
    private readonly audit: AuditService,
    @Inject(forwardRef(() => OrganizationsService)) private readonly orgs: OrganizationsService,
  ) {}

  @Get('events')
  async list(@Query() q: any, @Req() req: RequestLike) {
    const user = req.user!;
    // Admin global vê tudo; admin de org vê sua org; usuário comum não vê.
    if (user.role !== 'SUPER_ADMIN') {
      // permite apenas se orgId fornecido e membership admin
      if (!q.orgId) throw new ForbiddenException('orgId obrigatório para não-administradores globais.');
      await this.orgs.assertMembership(user.id, q.orgId, 'ADMIN');
    }
    if (user.role === 'SUPER_ADMIN') {
      return this.audit.listEvents({
        orgId: q.orgId,
        resourceType: q.resourceType,
        resourceId: q.resourceId,
        limit: q.limit ? Number(q.limit) : undefined,
      });
    }
    return this.audit.listEvents({
      orgId: q.orgId,
      resourceType: q.resourceType,
      resourceId: q.resourceId,
      limit: q.limit ? Number(q.limit) : undefined,
    });
  }
}
