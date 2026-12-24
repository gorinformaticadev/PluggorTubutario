import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditInput {
  orgId?: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  orgContextHash?: string | null;
  metadata?: any;
  actorUserId?: string | null;
  actorType?: string;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(input: AuditInput) {
    const event = await this.prisma.auditEvent.create({
      data: {
        orgId: input.orgId ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        orgContextHash: input.orgContextHash ?? null,
        metadata: input.metadata ? JSON.stringify(input.metadata) : null,
      },
    });
    await this.prisma.auditActorLink.create({
      data: {
        auditEventId: event.id,
        actorUserId: input.actorUserId ?? null,
        actorType: input.actorType ?? 'user',
      },
    });
    return event;
  }

  async listEvents(filters?: { orgId?: string; resourceType?: string; resourceId?: string; limit?: number }) {
    return this.prisma.auditEvent.findMany({
      where: {
        ...(filters?.orgId ? { orgId: filters.orgId } : {}),
        ...(filters?.resourceType ? { resourceType: filters.resourceType } : {}),
        ...(filters?.resourceId ? { resourceId: filters.resourceId } : {}),
      },
      include: { actorLink: true },
      orderBy: { createdAt: 'desc' },
      take: filters?.limit ?? 100,
    });
  }
}
