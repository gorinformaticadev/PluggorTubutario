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

  /**
   * Cria AuditEvent e AuditActorLink na mesma transação.
   * Se qualquer parte falhar, nada é gravado.
   * AuditEvent é append-only (triggers bloqueiam UPDATE/DELETE).
   */
  async log(input: AuditInput, tx?: any) {
    const client = tx ?? this.prisma;
    const run = async (c: any) => {
      const event = await c.auditEvent.create({
        data: {
          orgId: input.orgId ?? null,
          action: input.action,
          resourceType: input.resourceType,
          resourceId: input.resourceId,
          orgContextHash: input.orgContextHash ?? null,
          metadata: input.metadata ? JSON.stringify(input.metadata) : null,
        },
      });
      await c.auditActorLink.create({
        data: {
          auditEventId: event.id,
          actorUserId: input.actorUserId ?? null,
          actorType: input.actorType ?? 'user',
        },
      });
      return event;
    };
    if (tx) return run(tx);
    return this.prisma.$transaction(run);
  }

  async listEvents(filters?: {
    orgId?: string;
    orgIds?: string[];
    resourceType?: string;
    resourceId?: string;
    limit?: number;
  }) {
    const where: any = {
      ...(filters?.resourceType ? { resourceType: filters.resourceType } : {}),
      ...(filters?.resourceId ? { resourceId: filters.resourceId } : {}),
    };
    if (filters?.orgId) {
      where.orgId = filters.orgId;
    } else if (filters?.orgIds) {
      where.orgId = { in: filters.orgIds };
    }
    return this.prisma.auditEvent.findMany({
      where,
      include: { actorLink: true },
      orderBy: { createdAt: 'desc' },
      take: Math.min(filters?.limit ?? 100, 500),
    });
  }
}
