import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { AuditService } from '../audit/audit.service';
import { createHmac, createCipheriv, createDecipheriv, randomBytes, createHash } from 'crypto';

@Injectable()
export class DeletionService {
  private readonly hmacKey: string;
  private keyVersion: string;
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
    this.keyVersion = (process.env.DELETION_ACTIVE_KEY_VERSION || 'hmac-sha256-v1').trim();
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
      if (orgId && conv.orgId && conv.orgId !== orgId) throw new ForbiddenException('Escopo inválido.');
      const isOwner = conv.userId === userId;
      const globalAdmin = await this.isGlobalAdmin(userId);
      if (!isOwner && !globalAdmin) {
        if (conv.orgId) await this.orgs.assertMembership(userId, conv.orgId, 'ADMIN');
        else throw new ForbiddenException('Acesso negado.');
      }
    }
    if (subjectType === 'document') {
      const doc = await this.prisma.document.findUnique({ where: { id: subjectId } });
      if (!doc) throw new NotFoundException('Documento não encontrado.');
      if (orgId && doc.orgId && doc.orgId !== orgId) throw new ForbiddenException('Escopo inválido.');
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
    const subjectRef = this.encryptSubject(subjectId);
    const req = await this.prisma.$transaction(async (tx) => {
      const r = await tx.deletionRequest.create({
        data: { subjectType, subjectHash, subjectRef, requesterUserId: actorUserId, orgId: effectiveOrgId, reason: reason ?? null, status: 'pending' },
      });
      await this.audit.log({ orgId: effectiveOrgId, action: 'deletion.request', resourceType: subjectType, resourceId: subjectId, actorUserId, actorType: 'user', metadata: { deletionRequestId: r.id } }, tx);
      return r;
    });
    // process immediately; failures are persisted and can be retried
    try {
      await this.processAttempt(req.id, subjectType, subjectId, effectiveOrgId, actorUserId, subjectHash);
    } catch (e) {
      // request already marked failed; rethrow for caller awareness
    }
    return this.prisma.deletionRequest.findUnique({ where: { id: req.id } }) as any;
  }

  private async processAttempt(requestId: string, subjectType: string, subjectId: string, orgId: string | null, actorUserId: string, expectedHash?: string) {
    const req = await this.prisma.deletionRequest.findUnique({ where: { id: requestId } });
    if (!req) throw new NotFoundException('Solicitação não encontrada.');
    if (expectedHash && req.subjectHash !== expectedHash) throw new ForbiddenException('Integridade inválida.');
    await this.prisma.deletionRequest.update({
      where: { id: requestId },
      data: { status: 'processing', processingStartedAt: new Date(), attempts: { increment: 1 }, lastError: null },
    });
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.purge(tx, subjectType, subjectId);
        await tx.deletionTombstone.create({
          data: { deletionRequestId: requestId, subjectType, subjectHash: req.subjectHash, keyVersion: this.keyVersion },
        });
        await tx.deletionRequest.update({ where: { id: requestId }, data: { status: 'completed', completedAt: new Date(), lastError: null } });
        await this.audit.log({ orgId, action: 'deletion.complete', resourceType: subjectType, resourceId: subjectId, actorUserId, actorType: 'user', metadata: { deletionRequestId: requestId } }, tx);
      });
    } catch (e: any) {
      const msg = this.sanitizeError(e?.message);
      await this.prisma.deletionRequest.update({ where: { id: requestId }, data: { status: 'failed', lastError: msg } });
      await this.audit.log({ orgId, action: 'deletion.failed', resourceType: subjectType, resourceId: subjectId, actorUserId, actorType: 'user', metadata: { deletionRequestId: requestId, error: msg } });
      throw e;
    }
  }

  private encryptSubject(subjectId: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    const ct = Buffer.concat([cipher.update(subjectId, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, ct]).toString('base64');
  }

  private decryptSubject(ref: string): { subjectId: string } {
    const buf = Buffer.from(ref, 'base64');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const ct = buf.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey(), iv);
    decipher.setAuthTag(tag);
    const pt = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    return { subjectId: pt };
  }

  private encryptionKey(): Buffer {
    return createHash('sha256').update(process.env.DELETION_ENCRYPTION_KEY || this.hmacKey).digest();
  }

  private sanitizeError(msg?: string): string {
    if (!msg) return 'unknown error';
    return String(msg).slice(0, 500);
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
      try { await tx.userMemory.delete({ where: { id: subjectId } }); } catch {}
      return;
    }
    if (subjectType === 'org_memory') {
      await tx.memoryEmbedding.deleteMany({ where: { memoryId: subjectId } });
      await tx.memorySource.deleteMany({ where: { organizationMemoryId: subjectId } });
      await tx.memoryVersion.deleteMany({ where: { organizationMemoryId: subjectId } });
      try { await tx.organizationMemory.delete({ where: { id: subjectId } }); } catch {}
      return;
    }
    if (subjectType === 'conversation') {
      await tx.message.deleteMany({ where: { conversationId: subjectId } });
      try { await tx.conversation.delete({ where: { id: subjectId } }); } catch {}
      return;
    }
    if (subjectType === 'document') {
      await tx.chunk.deleteMany({ where: { documentId: subjectId } });
      try { await tx.document.delete({ where: { id: subjectId } }); } catch {}
      return;
    }
    throw new ForbiddenException(`Tipo de sujeito não suportado para expurgo: ${subjectType}`);
  }

  async processRequest(actorUserId: string, id: string) {
    const req = await this.prisma.deletionRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Solicitação não encontrada.');
    await this.authorizeByRequest(actorUserId, req);
    if (req.status === 'completed') return req;
    if (!req.subjectRef) throw new ForbiddenException('Reprocessamento indisponível: referência ausente.');
    const { subjectId } = this.decryptSubject(req.subjectRef);
    const expectedHash = this.hmacSubject(req.subjectType, subjectId);
    if (expectedHash !== req.subjectHash) throw new ForbiddenException('Integridade inválida.');
    await this.processAttempt(id, req.subjectType, subjectId, req.orgId, actorUserId, req.subjectHash);
    return this.prisma.deletionRequest.findUnique({ where: { id } }) as any;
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
