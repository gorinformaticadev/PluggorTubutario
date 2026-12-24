import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { AuditService } from '../audit/audit.service';
import { createHmac } from 'crypto';

@Injectable()
export class DeletionService {
  private readonly hmacKey: string;
  private readonly keyVersion = 'hmac-sha256-v1';
  private readonly keyRing = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly orgs: OrganizationsService,
    private readonly audit: AuditService,
  ) {
    const isProd = process.env.NODE_ENV === 'production';
    const raw = process.env.DELETION_HMAC_KEY;
    if (!raw || raw.trim().length < 32) {
      if (isProd) {
        throw new Error('DELETION_HMAC_KEY ausente ou inválida (mínimo 32 caracteres) em produção.');
      }
      // eslint-disable-next-line no-console
      console.warn('DELETION_HMAC_KEY ausente/inválida; usando chave de desenvolvimento (insegura, apenas dev).');
      this.hmacKey = 'dev-insecure-deletion-key-change-in-prod-0000000000000000';
    } else {
      this.hmacKey = raw.trim();
    }
    // Rotação: versões anteriores podem ser fornecidas via DELETION_HMAC_KEY_<VERSION>.
    this.keyRing.set(this.keyVersion, this.hmacKey);
    for (const [k, v] of Object.entries(process.env)) {
      if (k.startsWith('DELETION_HMAC_KEY_') && v && v.trim().length >= 32) {
        const ver = k.replace('DELETION_HMAC_KEY_', '').toLowerCase().replace(/_/g, '-');
        this.keyRing.set(`hmac-sha256-${ver}`, v.trim());
      }
    }
  }

  private hmacSubject(subjectType: string, subjectId: string, keyVersion: string = this.keyVersion): string {
    const key = this.keyRing.get(keyVersion) ?? this.hmacKey;
    return createHmac('sha256', key).update(`${subjectType}:${subjectId}`).digest('hex');
  }

  keyForVersion(version: string): string | null {
    return this.keyRing.get(version) ?? null;
  }

  private async isGlobalAdmin(userId: string): Promise<boolean> {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, active: true } });
    return !!u && u.active && u.role === 'SUPER_ADMIN';
  }

  private async authorizeSubject(userId: string, orgId: string | null, subjectType: string, subjectId: string) {
    if (orgId) {
      const globalAdmin = await this.isGlobalAdmin(userId);
      if (!globalAdmin) await this.orgs.assertMembership(userId, orgId, 'ADMIN');
    } else {
      // sem org: apenas global admin ou proprietário
      if (!(await this.isGlobalAdmin(userId))) {
        // permite proprietário para user_memory
        if (subjectType === 'user_memory') {
          const mem = await this.prisma.userMemory.findUnique({ where: { id: subjectId } });
          if (!mem || mem.ownerUserId !== userId) throw new ForbiddenException('Acesso negado.');
        } else {
          throw new ForbiddenException('Acesso negado.');
        }
      }
    }
    // subject-level validations
    if (subjectType === 'org_memory') {
      const mem = await this.prisma.organizationMemory.findUnique({ where: { id: subjectId } });
      if (!mem) throw new NotFoundException('Memória não encontrada.');
      if (orgId && mem.orgId !== orgId) throw new ForbiddenException('Escopo inválido.');
    }
    if (subjectType === 'conversation') {
      const conv = await this.prisma.conversation.findUnique({ where: { id: subjectId } });
      if (!conv) throw new NotFoundException('Conversa não encontrada.');
      if (conv.userId !== userId && !(await this.isGlobalAdmin(userId))) {
        // allow org admin if conv.orgId
        if (conv.orgId) {
          await this.orgs.assertMembership(userId, conv.orgId, 'ADMIN');
        } else {
          throw new ForbiddenException('Acesso negado.');
        }
      }
    }
    if (subjectType === 'document') {
      const doc = await this.prisma.document.findUnique({ where: { id: subjectId } });
      if (!doc) throw new NotFoundException('Documento não encontrado.');
      if (doc.orgId) {
        if (!(await this.isGlobalAdmin(userId))) {
          await this.orgs.assertMembership(userId, doc.orgId, 'ADMIN');
        }
      } else {
        if (!(await this.isGlobalAdmin(userId))) throw new ForbiddenException('Acesso negado.');
      }
    }
  }

  async requestDeletion(actorUserId: string, orgId: string | null, subjectType: string, subjectId: string, reason?: string) {
    await this.authorizeSubject(actorUserId, orgId, subjectType, subjectId);
    const effectiveOrgId = orgId ?? (await this.inferOrgId(subjectType, subjectId));
    const subjectHash = this.hmacSubject(subjectType, subjectId);
    return this.prisma.$transaction(async (tx) => {
      const req = await tx.deletionRequest.create({
        data: { subjectType, subjectHash, requesterUserId: actorUserId, orgId: effectiveOrgId, reason: reason ?? null, status: 'processing' },
      });
      await this.audit.log({ orgId: effectiveOrgId, action: 'deletion.request', resourceType: subjectType, resourceId: subjectId, actorUserId, actorType: 'user', metadata: { deletionRequestId: req.id } }, tx);
      // process immediately; if purge fails, transaction rolls back (no tombstone, no completed)
      await this.purge(tx, subjectType, subjectId);
      await tx.deletionTombstone.create({
        data: { deletionRequestId: req.id, subjectType, subjectHash, keyVersion: this.keyVersion },
      });
      await tx.deletionRequest.update({ where: { id: req.id }, data: { status: 'completed', completedAt: new Date() } });
      const final = await tx.deletionRequest.findUnique({ where: { id: req.id } });
      await this.audit.log({ orgId: effectiveOrgId, action: 'deletion.complete', resourceType: subjectType, resourceId: subjectId, actorUserId, actorType: 'user', metadata: { deletionRequestId: req.id } }, tx);
      return final!;
    }).catch(async (e) => {
      // best-effort mark failed if request persisted (it won't due to rollback)
      throw e;
    });
  }

  private async inferOrgId(subjectType: string, subjectId: string): Promise<string | null> {
    if (subjectType === 'org_memory') {
      const m = await this.prisma.organizationMemory.findUnique({ where: { id: subjectId }, select: { orgId: true } });
      return m?.orgId ?? null;
    }
    if (subjectType === 'user_memory') {
      const m = await this.prisma.userMemory.findUnique({ where: { id: subjectId }, select: { originOrgId: true } });
      return m?.originOrgId ?? null;
    }
    return null;
  }

  private async purge(tx: any, subjectType: string, subjectId: string) {
    if (subjectType === 'user_memory') {
      await tx.memoryEmbedding.deleteMany({ where: { memoryId: subjectId } });
      await tx.memorySource.deleteMany({ where: { userMemoryId: subjectId } });
      await tx.memoryVersion.deleteMany({ where: { userMemoryId: subjectId } });
      await tx.userMemory.delete({ where: { id: subjectId } });
      return;
    }
    if (subjectType === 'org_memory') {
      await tx.memoryEmbedding.deleteMany({ where: { memoryId: subjectId } });
      await tx.memorySource.deleteMany({ where: { organizationMemoryId: subjectId } });
      await tx.memoryVersion.deleteMany({ where: { organizationMemoryId: subjectId } });
      await tx.organizationMemory.delete({ where: { id: subjectId } });
      return;
    }
    if (subjectType === 'conversation') {
      await tx.message.deleteMany({ where: { conversationId: subjectId } });
      await tx.conversation.delete({ where: { id: subjectId } });
      return;
    }
    if (subjectType === 'document') {
      await tx.chunk.deleteMany({ where: { documentId: subjectId } });
      await tx.document.delete({ where: { id: subjectId } });
      return;
    }
    throw new ForbiddenException(`Tipo de sujeito não suportado para expurgo: ${subjectType}`);
  }

  async processRequest(actorUserId: string, id: string) {
    const req = await this.prisma.deletionRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Solicitação não encontrada.');
    await this.authorizeByRequest(actorUserId, req);
    if (req.status === 'completed') return req;
    throw new ForbiddenException('Reprocessamento automático indisponível: identificador do sujeito não armazenado; solicite nova exclusão se necessário.');
  }

  private async authorizeByRequest(actorUserId: string, req: any) {
    if (req.orgId) {
      const globalAdmin = await this.isGlobalAdmin(actorUserId);
      if (!globalAdmin) await this.orgs.assertMembership(actorUserId, req.orgId, 'ADMIN');
    } else {
      if (!(await this.isGlobalAdmin(actorUserId))) {
        // requester can process own
        if (req.requesterUserId !== actorUserId) throw new ForbiddenException('Acesso negado.');
      }
    }
  }

  private async findSubjectId(subjectType: string, subjectHash: string): Promise<string | null> {
    // We cannot reverse hash; deletion request doesn't store subjectId. So processing relies on stored id? 
    // Since requestDeletion processes immediately, processRequest is mostly retry for pending. Without subjectId we cannot purge.
    // Return null to mark completed (assume already gone).
    return null;
  }

  async completeRequest(actorUserId: string, id: string) {
    const req = await this.prisma.deletionRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Solicitação não encontrada.');
    await this.authorizeByRequest(actorUserId, req);
    if (req.status !== 'completed') throw new ForbiddenException('Solicitação não foi processada com sucesso.');
    return req;
  }

  async listRequests(actorUserId: string, orgId?: string) {
    const globalAdmin = await this.isGlobalAdmin(actorUserId);
    if (orgId) {
      if (!globalAdmin) await this.orgs.assertMembership(actorUserId, orgId, 'ADMIN');
      return this.prisma.deletionRequest.findMany({ where: { orgId }, orderBy: { createdAt: 'desc' }, take: 200 });
    }
    if (!globalAdmin) {
      // apenas próprias solicitações
      return this.prisma.deletionRequest.findMany({ where: { requesterUserId: actorUserId }, orderBy: { createdAt: 'desc' }, take: 200 });
    }
    return this.prisma.deletionRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
  }
}
