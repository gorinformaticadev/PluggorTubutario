import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuditService } from './audit.service';
import { AuthGuard } from '../auth/auth.guard';
import { Roles } from '../auth/auth.guard';

@Controller('audit')
@UseGuards(AuthGuard)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get('events')
  list(@Query() q: any) {
    return this.audit.listEvents({ orgId: q.orgId, resourceType: q.resourceType, resourceId: q.resourceId, limit: q.limit ? Number(q.limit) : undefined });
  }
}
