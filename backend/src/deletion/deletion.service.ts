import { Injectable, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { AuditService } from '../audit/audit.service';
import { createHash } from 'crypto';

@Injectable()
export class DeletionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orgs: OrganizationsService,
    private readonly audit: AuditService,
  ) {}

  private hashSubject(subjectType: string, subjectId: string): string {
    return createHash('sha256').update(`${subjectType}:${subjectId}`).digest('hex');
  }

  async requestDeletion(userId: string, orgId: string | null, subjectType: string, subjectId: string, reason?: string) {
    if (orgId) await this.orgs.assertMembership(userId, orgId, 'ADMIN');
    const subjectHash = this.hashSubject(subjectType, subjectId);
    const req = await this.prisma.deletionRequest.create({
      data: { subjectType, subjectHash, requesterUserId: userId, orgId: orgId ?? null, reason: reason ?? null, status: 'pending' },
    });
    await this.prisma.deletionTombstone.create({
      data: { deletionRequestId: req.id, subjectType, subjectHash, keyVersion: 'v1' },
    });
    await this.audit.log({ orgId: orgId ?? null, action: 'deletion.request', resourceType: subjectType, resourceId: subjectId, actorUserId: userId, actorType: 'user', metadata: { deletionRequestId: req.id } });
    return req;
  }

  async listRequests(orgId?: string) {
    return this.prisma.deletionRequest.findMany({
      where: orgId ? { orgId } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async completeRequest(userId: string, id: string) {
    const req = await this.prisma.deletionRequest.findUnique({ where: { id } });
    if (!req) throw new ForbiddenException('Solicitação não encontrada.');
    if (req.orgId) await this.orgs.assertMembership(userId, req.orgId, 'ADMIN');
    return this.prisma.deletionRequest.update({ where: { id }, data: { status: 'completed', completedAt: new Date() } });
  }
}
