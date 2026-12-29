import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { AuditService } from '../audit/audit.service';
import { RagService } from '../rag/rag.service';

export interface ProposalSource {
  title: string;
  url?: string | null;
  kind?: string;
}

export interface CreateProposalInput {
  userId: string;
  orgId?: string | null;
  conversationId?: string | null;
  origin?: string;
  title?: string;
  content?: string;
  question?: string | null;
  sources?: ProposalSource[];
}

const MAX_TITLE = 200;
const MAX_CONTENT = 200000;

@Injectable()
export class ProposalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orgs: OrganizationsService,
    private readonly audit: AuditService,
    private readonly rag: RagService,
  ) {}

  private async isGlobalAdmin(userId: string, client: any = this.prisma): Promise<boolean> {
    const u = await client.user.findUnique({ where: { id: userId }, select: { role: true, active: true } });
    return !!u && u.active && u.role === 'SUPER_ADMIN';
  }

  private async assertCanReview(userId: string, orgId: string | null, client: any = this.prisma): Promise<void> {
    if (orgId) {
      await this.orgs.assertMembership(userId, orgId, 'ADMIN', client);
    } else if (!(await this.isGlobalAdmin(userId, client))) {
      throw new ForbiddenException('Apenas administrador global pode revisar propostas globais.');
    }
  }

  async create(input: CreateProposalInput) {
    const title = (input.title?.trim() || this.deriveTitle(input.question ?? '')).slice(0, MAX_TITLE);
    const content = (input.content ?? '').trim();
    if (!title) throw new BadRequestException('Informe o título da proposta.');
    if (!content) throw new BadRequestException('Informe o conteúdo da proposta.');
    if (content.length > MAX_CONTENT) throw new BadRequestException('Conteúdo excede o limite.');
    const orgId = input.orgId ?? null;
    if (orgId) {
      await this.orgs.assertMembership(input.userId, orgId, 'USER');
    } else if (!(await this.isGlobalAdmin(input.userId))) {
      // Usuários comuns propõem no escopo global apenas como sugestão; a revisão exige SUPER_ADMIN.
      // Mantemos permitido para não bloquear propostas vindas do chat.
    }
    const sources = Array.isArray(input.sources) ? input.sources.slice(0, 8) : [];
    const proposal = await this.prisma.knowledgeProposal.create({
      data: {
        orgId,
        proposedByUserId: input.userId,
        conversationId: input.conversationId ?? null,
        origin: input.origin ?? 'manual',
        title,
        content,
        question: input.question?.trim()?.slice(0, 2000) ?? null,
        sources: sources.length > 0 ? JSON.stringify(sources) : null,
        status: 'pending_review',
      },
    });
    await this.audit.log({
      orgId,
      action: 'knowledge.proposal.create',
      resourceType: 'KnowledgeProposal',
      resourceId: proposal.id,
      actorUserId: input.userId,
      actorType: 'user',
      metadata: { origin: proposal.origin },
    });
    return this.serialize(proposal);
  }

  private deriveTitle(question: string): string {
    const clean = question.replace(/\s+/g, ' ').trim();
    if (!clean) return 'Proposta de conhecimento';
    return clean.length > 120 ? `${clean.slice(0, 117)}...` : clean;
  }

  private serialize(row: any) {
    let parsedSources: ProposalSource[] = [];
    if (row.sources) {
      try {
        const raw = JSON.parse(row.sources);
        if (Array.isArray(raw)) parsedSources = raw;
      } catch {
        parsedSources = [];
      }
    }
    return { ...row, sources: parsedSources };
  }

  async list(userId: string, filters?: { status?: string; orgId?: string | null }) {
    const globalAdmin = await this.isGlobalAdmin(userId);
    const where: any = {};
    if (filters?.status) where.status = filters.status;
    if (filters?.orgId) {
      if (!globalAdmin) await this.orgs.assertMembership(userId, filters.orgId, 'USER');
      where.orgId = filters.orgId;
    } else if (!globalAdmin) {
      const memberships = await this.prisma.membership.findMany({ where: { userId, active: true }, select: { orgId: true, role: true } });
      const adminOrgIds = memberships.filter((m) => m.role === 'ADMIN').map((m) => m.orgId);
      const memberOrgIds = memberships.map((m) => m.orgId);
      where.OR = [
        { proposedByUserId: userId },
        ...(adminOrgIds.length > 0 ? [{ orgId: { in: adminOrgIds } }] : []),
        // Membros veem propostas já aprovadas/rejeitadas do seu escopo; pendentes ficam para revisão.
        { status: { in: ['approved', 'rejected'] }, orgId: { in: memberOrgIds.length > 0 ? memberOrgIds : ['__none__'] } },
      ];
    }
    const rows = await this.prisma.knowledgeProposal.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 });
    return rows.map((r) => this.serialize(r));
  }

  async approve(actorUserId: string, id: string, edits?: { title?: string; content?: string }) {
    const proposal = await this.prisma.knowledgeProposal.findUnique({ where: { id } });
    if (!proposal) throw new NotFoundException('Proposta não encontrada.');
    if (proposal.status !== 'pending_review') throw new ForbiddenException('Apenas propostas pendentes podem ser aprovadas.');
    if (proposal.proposedByUserId === actorUserId) {
      throw new ForbiddenException('O autor não pode aprovar a própria proposta (revisão independente).');
    }
    await this.assertCanReview(actorUserId, proposal.orgId);
    const title = (edits?.title?.trim() || proposal.title).slice(0, MAX_TITLE);
    const content = (edits?.content ?? proposal.content).trim();
    if (!title || !content) throw new BadRequestException('Título e conteúdo são obrigatórios.');
    if (content.length > MAX_CONTENT) throw new BadRequestException('Conteúdo excede o limite.');

    const locked = await this.prisma.knowledgeProposal.updateMany({
      where: { id, status: 'pending_review' },
      data: {
        status: 'approved',
        title,
        content,
        reviewedByUserId: actorUserId,
        reviewedAt: new Date(),
        updatedAt: new Date(),
      },
    });
    if (locked.count !== 1) throw new ForbiddenException('Proposta já revisada.');

    try {
      const doc = await this.rag.ingest(title, content, `proposta:${proposal.id}`, 'knowledge', {
        notes: proposal.question ? `Pergunta de origem: ${proposal.question}` : null,
        lastSyncedAt: new Date(),
      }, proposal.orgId);
      await this.prisma.knowledgeProposal.update({ where: { id }, data: { documentId: doc.id } });
      await this.audit.log({
        orgId: proposal.orgId,
        action: 'knowledge.proposal.approve',
        resourceType: 'KnowledgeProposal',
        resourceId: id,
        actorUserId,
        actorType: 'admin',
        metadata: { documentId: doc.id },
      });
      return this.serialize(await this.prisma.knowledgeProposal.findUnique({ where: { id } }));
    } catch (err) {
      // Falha ao indexar: devolve para revisão para permitir nova tentativa.
      await this.prisma.knowledgeProposal.updateMany({
        where: { id, status: 'approved' },
        data: { status: 'pending_review', reviewedByUserId: null, reviewedAt: null },
      });
      throw err;
    }
  }

  async reject(actorUserId: string, id: string, reason?: string) {
    const proposal = await this.prisma.knowledgeProposal.findUnique({ where: { id } });
    if (!proposal) throw new NotFoundException('Proposta não encontrada.');
    if (proposal.status !== 'pending_review') throw new ForbiddenException('Apenas propostas pendentes podem ser rejeitadas.');
    if (proposal.proposedByUserId === actorUserId) {
      throw new ForbiddenException('O autor não pode revisar a própria proposta.');
    }
    await this.assertCanReview(actorUserId, proposal.orgId);
    const res = await this.prisma.knowledgeProposal.updateMany({
      where: { id, status: 'pending_review' },
      data: {
        status: 'rejected',
        reviewedByUserId: actorUserId,
        reviewedAt: new Date(),
        reviewNote: reason?.trim()?.slice(0, 500) || null,
        updatedAt: new Date(),
      },
    });
    if (res.count !== 1) throw new ForbiddenException('Proposta já revisada.');
    await this.audit.log({
      orgId: proposal.orgId,
      action: 'knowledge.proposal.reject',
      resourceType: 'KnowledgeProposal',
      resourceId: id,
      actorUserId,
      actorType: 'admin',
      metadata: reason ? { reason: reason.slice(0, 200) } : undefined,
    });
    return this.serialize(await this.prisma.knowledgeProposal.findUnique({ where: { id } }));
  }
}
