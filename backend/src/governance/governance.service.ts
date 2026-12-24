import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class GovernanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orgs: OrganizationsService,
    private readonly audit: AuditService,
  ) {}

  async createDraft(userId: string, orgId: string | null, data: { title: string; content: string }) {
    if (orgId) await this.orgs.assertMembership(userId, orgId, 'USER');
    const k = await this.prisma.sharedKnowledge.create({
      data: { orgId: orgId ?? null, title: data.title, content: data.content, status: 'draft', createdByUserId: userId, version: 1 },
    });
    await this.prisma.knowledgeVersion.create({
      data: { knowledgeId: k.id, version: 1, content: data.content, changeType: 'create', actorUserId: userId },
    });
    await this.audit.log({ orgId: orgId ?? null, action: 'knowledge.draft.create', resourceType: 'SharedKnowledge', resourceId: k.id, actorUserId: userId, actorType: 'user' });
    return k;
  }

  async submitForReview(userId: string, id: string) {
    const k = await this.get(id);
    if (k.createdByUserId !== userId) throw new ForbiddenException('Apenas o autor pode submeter.');
    return this.prisma.sharedKnowledge.update({ where: { id }, data: { status: 'pending_review' } });
  }

  async approve(userId: string, orgId: string | null, id: string) {
    const k = await this.get(id);
    if (orgId && k.orgId !== orgId) throw new ForbiddenException('Escopo inválido.');
    await this.orgs.assertMembership(userId, k.orgId ?? orgId!, 'ADMIN').catch(() => {});
    const updated = await this.prisma.sharedKnowledge.update({
      where: { id },
      data: { status: 'approved', approvedByUserId: userId, approvedAt: new Date(), version: k.version + 1 },
    });
    await this.prisma.knowledgeVersion.create({
      data: { knowledgeId: id, version: updated.version, content: k.content, changeType: 'approve', actorUserId: userId },
    });
    await this.audit.log({ orgId: k.orgId, action: 'knowledge.approve', resourceType: 'SharedKnowledge', resourceId: id, actorUserId: userId, actorType: 'user' });
    return updated;
  }

  async publish(userId: string, id: string) {
    const k = await this.get(id);
    if (k.status !== 'approved') throw new ForbiddenException('Apenas conhecimento aprovado pode ser publicado.');
    const updated = await this.prisma.sharedKnowledge.update({
      where: { id },
      data: { status: 'published', publishedAt: new Date() },
    });
    await this.prisma.knowledgeVersion.create({
      data: { knowledgeId: id, version: updated.version, content: k.content, changeType: 'publish', actorUserId: userId },
    });
    await this.audit.log({ orgId: k.orgId, action: 'knowledge.publish', resourceType: 'SharedKnowledge', resourceId: id, actorUserId: userId, actorType: 'user' });
    return updated;
  }

  async reject(userId: string, id: string, reason?: string) {
    const k = await this.get(id);
    const updated = await this.prisma.sharedKnowledge.update({
      where: { id },
      data: { status: 'rejected' },
    });
    await this.prisma.knowledgeVersion.create({
      data: { knowledgeId: id, version: k.version, content: k.content, changeType: 'reject', changeReason: reason, actorUserId: userId },
    });
    await this.audit.log({ orgId: k.orgId, action: 'knowledge.reject', resourceType: 'SharedKnowledge', resourceId: id, actorUserId: userId, actorType: 'user' });
    return updated;
  }

  async list(orgId?: string | null, status?: string) {
    return this.prisma.sharedKnowledge.findMany({
      where: {
        ...(orgId ? { orgId } : {}),
        ...(status ? { status } : {}),
        deletedAt: null,
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async get(id: string) {
    const k = await this.prisma.sharedKnowledge.findUnique({ where: { id } });
    if (!k || k.deletedAt) throw new NotFoundException('Conhecimento não encontrado.');
    return k;
  }

  async remove(userId: string, id: string) {
    const k = await this.get(id);
    await this.prisma.sharedKnowledge.update({ where: { id }, data: { deletedAt: new Date(), status: 'archived' } });
    await this.audit.log({ orgId: k.orgId, action: 'knowledge.delete', resourceType: 'SharedKnowledge', resourceId: id, actorUserId: userId, actorType: 'user' });
    return { ok: true };
  }
}
