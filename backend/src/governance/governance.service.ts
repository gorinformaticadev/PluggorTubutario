import { BadRequestException, Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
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

  private async get(id: string, userId?: string) {
    const k = await this.prisma.sharedKnowledge.findUnique({ where: { id } });
    if (!k || k.deletedAt) throw new NotFoundException('Conhecimento não encontrado.');
    if (userId && k.orgId) {
      await this.orgs.assertMembership(userId, k.orgId, 'USER');
    }
    if (userId && !k.orgId) {
      const globalAdmin = await this.isGlobalAdmin(userId);
      if (!globalAdmin && !['approved', 'published'].includes(k.status)) {
        throw new NotFoundException('Conhecimento não encontrado.');
      }
    }
    return k;
  }

  private async isGlobalAdmin(userId: string, client: any = this.prisma): Promise<boolean> {
    const u = await client.user.findUnique({ where: { id: userId }, select: { role: true, active: true } });
    return !!u && u.active && u.role === 'SUPER_ADMIN';
  }

  private async assertCanManageOrg(userId: string, orgId: string | null, client: any = this.prisma) {
    if (orgId) {
      await this.orgs.assertMembership(userId, orgId, 'ADMIN', client);
    } else {
      if (!(await this.isGlobalAdmin(userId, client))) {
        throw new ForbiddenException('Apenas administrador global pode gerenciar conhecimento global.');
      }
    }
  }

  async createDraft(userId: string, orgId: string | null, data: { title: string; content: string }) {
    if (!data?.title?.trim() || !data?.content?.trim()) throw new ForbiddenException('Título e conteúdo são obrigatórios.');
    if (typeof data.title !== 'string' || data.title.length > 200) throw new BadRequestException('Título excede 200 caracteres.');
    if (typeof data.content !== 'string' || data.content.length > 200000) throw new BadRequestException('Conteúdo excede 200000 caracteres.');
    if (orgId) {
      await this.orgs.assertMembership(userId, orgId, 'USER');
    } else {
      if (!(await this.isGlobalAdmin(userId))) throw new ForbiddenException('Apenas SUPER_ADMIN pode criar conhecimento global.');
    }
    return this.prisma.$transaction(async (tx) => {
      // Revalidação efetiva dentro do contexto transacional.
      if (orgId) {
        await this.orgs.assertMembership(userId, orgId, 'USER', tx);
      } else if (!(await this.isGlobalAdmin(userId, tx))) {
        throw new ForbiddenException('Apenas SUPER_ADMIN pode criar conhecimento global.');
      }
      const k = await tx.sharedKnowledge.create({
        data: { orgId: orgId ?? null, title: data.title.trim(), content: data.content, status: 'draft', createdByUserId: userId, version: 1 },
      });
      await tx.knowledgeVersion.create({
        data: { knowledgeId: k.id, version: 1, content: data.content, changeType: 'create', actorUserId: userId },
      });
      await this.audit.log({ orgId: orgId ?? null, action: 'knowledge.draft.create', resourceType: 'SharedKnowledge', resourceId: k.id, actorUserId: userId, actorType: 'user' }, tx);
      return k;
    });
  }

  async submitForReview(userId: string, id: string) {
    const k = await this.get(id, userId);
    if (k.createdByUserId !== userId) throw new ForbiddenException('Apenas o autor pode submeter.');
    if (k.status !== 'draft' && k.status !== 'rejected') throw new ForbiddenException('Estado inválido para submissão.');
    return this.prisma.$transaction(async (tx) => {
      if (k.orgId) await this.orgs.assertMembership(userId, k.orgId, 'USER', tx);
      else if (!(await this.isGlobalAdmin(userId, tx))) {
        throw new ForbiddenException('Apenas administrador global pode gerenciar conhecimento global.');
      }
      const res = await tx.sharedKnowledge.updateMany({
        where: { id, status: { in: ['draft', 'rejected'] }, version: k.version, createdByUserId: userId },
        data: { status: 'pending_review', version: k.version + 1 },
      });
      if (res.count !== 1) throw new ForbiddenException('Transição inválida ou concorrência detectada.');
      const updated = await tx.sharedKnowledge.findUnique({ where: { id } });
      const nextVersion = updated?.version ?? k.version + 1;
      await tx.knowledgeVersion.create({
        data: { knowledgeId: id, version: nextVersion, content: k.content, changeType: 'submit', actorUserId: userId },
      });
      await this.audit.log({ orgId: k.orgId, action: 'knowledge.submit', resourceType: 'SharedKnowledge', resourceId: id, actorUserId: userId, actorType: 'user' }, tx);
      return updated;
    });
  }

  async approve(userId: string, id: string) {
    const k = await this.get(id, userId);
    if (k.status !== 'pending_review') throw new ForbiddenException('Apenas conhecimento pendente pode ser aprovado.');
    if (k.createdByUserId === userId) throw new ForbiddenException('O autor não pode aprovar seu próprio conteúdo (revisão independente).');
    return this.prisma.$transaction(async (tx) => {
      await this.assertCanManageOrg(userId, k.orgId, tx);
      const res = await tx.sharedKnowledge.updateMany({
        where: { id, status: 'pending_review', version: k.version, createdByUserId: { not: userId } },
        data: { status: 'approved', approvedByUserId: userId, approvedAt: new Date(), version: k.version + 1 },
      });
      if (res.count !== 1) throw new ForbiddenException('Transição inválida ou concorrência detectada.');
      const updated = await tx.sharedKnowledge.findUnique({ where: { id } });
      const nextVersion = updated?.version ?? k.version + 1;
      await tx.knowledgeVersion.create({
        data: { knowledgeId: id, version: nextVersion, content: k.content, changeType: 'approve', actorUserId: userId },
      });
      await this.audit.log({ orgId: k.orgId, action: 'knowledge.approve', resourceType: 'SharedKnowledge', resourceId: id, actorUserId: userId, actorType: 'admin' }, tx);
      return updated;
    });
  }

  async publish(userId: string, id: string) {
    const k = await this.get(id, userId);
    if (k.status !== 'approved') throw new ForbiddenException('Apenas conhecimento aprovado pode ser publicado.');
    return this.prisma.$transaction(async (tx) => {
      await this.assertCanManageOrg(userId, k.orgId, tx);
      const res = await tx.sharedKnowledge.updateMany({
        where: { id, status: 'approved', version: k.version, approvedByUserId: { not: null } },
        data: { status: 'published', publishedAt: new Date(), version: k.version + 1 },
      });
      if (res.count !== 1) throw new ForbiddenException('Transição inválida ou concorrência detectada.');
      const updated = await tx.sharedKnowledge.findUnique({ where: { id } });
      const nextVersion = updated?.version ?? k.version + 1;
      await tx.knowledgeVersion.create({
        data: { knowledgeId: id, version: nextVersion, content: k.content, changeType: 'publish', actorUserId: userId },
      });
      await this.audit.log({ orgId: k.orgId, action: 'knowledge.publish', resourceType: 'SharedKnowledge', resourceId: id, actorUserId: userId, actorType: 'admin' }, tx);
      return updated;
    });
  }

  async reject(userId: string, id: string, reason?: string) {
    const k = await this.get(id, userId);
    if (k.status !== 'pending_review') throw new ForbiddenException('Apenas conhecimento pendente pode ser rejeitado.');
    return this.prisma.$transaction(async (tx) => {
      await this.assertCanManageOrg(userId, k.orgId, tx);
      const res = await tx.sharedKnowledge.updateMany({
        where: { id, status: 'pending_review', version: k.version },
        data: { status: 'rejected', version: k.version + 1 },
      });
      if (res.count !== 1) throw new ForbiddenException('Transição inválida ou concorrência detectada.');
      const updated = await tx.sharedKnowledge.findUnique({ where: { id } });
      const nextVersion = updated?.version ?? k.version + 1;
      await tx.knowledgeVersion.create({
        data: { knowledgeId: id, version: nextVersion, content: k.content, changeType: 'reject', changeReason: reason, actorUserId: userId },
      });
      await this.audit.log({ orgId: k.orgId, action: 'knowledge.reject', resourceType: 'SharedKnowledge', resourceId: id, actorUserId: userId, actorType: 'admin', metadata: { reason } }, tx);
      return updated;
    });
  }

  async list(userId: string, orgId?: string | null, status?: string) {
    // usuário vê apenas orgs onde tem membership; global admin vê tudo
    const globalAdmin = await this.isGlobalAdmin(userId);
    const where: any = {
      ...(status ? { status } : {}),
      deletedAt: null,
    };
    if (orgId) {
      if (!globalAdmin) await this.orgs.assertMembership(userId, orgId, 'USER');
      where.orgId = orgId;
    } else if (!globalAdmin) {
      const memberships = await this.prisma.membership.findMany({ where: { userId, active: true }, select: { orgId: true } });
      const orgIds = memberships.map((m) => m.orgId);
      where.OR = [{ orgId: null }, { orgId: { in: orgIds } }];
    }
    if (!globalAdmin) {
      // Somente ADMIN da organizacao explicita pode ver rascunhos/pendentes/rejeitados.
      let canSeeDrafts = false;
      if (orgId) {
        try {
          await this.orgs.assertMembership(userId, orgId, 'ADMIN');
          canSeeDrafts = true;
        } catch {
          canSeeDrafts = false;
        }
      }
      if (!canSeeDrafts) {
        if (status && !['approved', 'published'].includes(status)) {
          return [];
        }
        where.status = { in: ['approved', 'published'] };
      }
    }
    return this.prisma.sharedKnowledge.findMany({ where, orderBy: { updatedAt: 'desc' } });
  }

  async remove(userId: string, id: string) {
    const k = await this.get(id, userId);
    const isAuthor = k.createdByUserId === userId;
    const canAuthorRemove = isAuthor && ['draft', 'rejected'].includes(k.status);
    // publicado: somente admin (autor não remove publicado)
    const globalAdminPrecheck = await this.isGlobalAdmin(userId);
    if (k.status === 'published' && isAuthor && !globalAdminPrecheck) {
      throw new ForbiddenException('Conteúdo publicado não pode ser removido pelo autor.');
    }
    return this.prisma.$transaction(async (tx) => {
      const globalAdmin = await this.isGlobalAdmin(userId, tx);
      if (canAuthorRemove) {
        if (k.orgId) await this.orgs.assertMembership(userId, k.orgId, 'USER', tx);
      } else {
        await this.assertCanManageOrg(userId, k.orgId, tx);
      }
      if (k.status === 'published' && isAuthor && !globalAdmin) {
        throw new ForbiddenException('Conteúdo publicado não pode ser removido pelo autor.');
      }
      const where = canAuthorRemove
        ? { id, version: k.version, status: { in: ['draft', 'rejected'] }, createdByUserId: userId, deletedAt: null }
        : { id, version: k.version, deletedAt: null };
      const res = await tx.sharedKnowledge.updateMany({
        where,
        data: { deletedAt: new Date(), status: 'archived', version: k.version + 1 },
      });
      if (res.count !== 1) throw new ForbiddenException('Transição inválida ou concorrência detectada.');
      const nextVersion = k.version + 1;
      await tx.knowledgeVersion.create({
        data: { knowledgeId: id, version: nextVersion, content: k.content, changeType: 'archive', actorUserId: userId },
      });
      await this.audit.log(
        { orgId: k.orgId, action: 'knowledge.delete', resourceType: 'SharedKnowledge', resourceId: id, actorUserId: userId, actorType: isAuthor && !globalAdmin ? 'user' : 'admin' },
        tx,
      );
      return { ok: true };
    });
  }
}
