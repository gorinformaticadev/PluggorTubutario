import { Injectable, ForbiddenException, NotFoundException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { AuditService } from '../audit/audit.service';
import { createHmac, createCipheriv, createDecipheriv, randomBytes, createHash } from 'crypto';

const ABANDONED_MS = 5 * 60 * 1000;

@Injectable()
export class DeletionService {
  private readonly hmacKey: string;
  private hmacKeyVersion: string;
  private readonly hmacKeyRing = new Map<string, string>();

  private readonly encryptionKey: string;
  private encryptionKeyVersion: string;
  private readonly encryptionKeyRing = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly orgs: OrganizationsService,
    private readonly audit: AuditService,
  ) {
    const isProd = process.env.NODE_ENV === 'production';

    // --- HMAC key ---
    const rawHmac = process.env.DELETION_HMAC_KEY;
    if (!rawHmac || rawHmac.trim().length < 32) {
      if (isProd) {
        throw new Error('DELETION_HMAC_KEY ausente ou inválida (mínimo 32 caracteres) em produção.');
      }
      // eslint-disable-next-line no-console
      console.warn('DELETION_HMAC_KEY ausente/inválida; usando chave de desenvolvimento (insegura, apenas dev).');
      this.hmacKey = 'dev-insecure-deletion-hmac-key-change-in-prod-0000000000000000';
    } else {
      this.hmacKey = rawHmac.trim();
    }
    this.hmacKeyVersion = (process.env.DELETION_ACTIVE_KEY_VERSION || 'hmac-sha256-v1').trim();
    this.hmacKeyRing.set(this.hmacKeyVersion, this.hmacKey);
    for (const [k, v] of Object.entries(process.env)) {
      if (k.startsWith('DELETION_HMAC_KEY_') && v && v.trim().length >= 32) {
        const ver = k.replace('DELETION_HMAC_KEY_', '').toLowerCase().replace(/_/g, '-');
        this.hmacKeyRing.set(`hmac-sha256-${ver}`, v.trim());
      }
    }

    // --- Encryption key (independente do HMAC) ---
    const rawEnc = process.env.DELETION_ENCRYPTION_KEY;
    if (!rawEnc || rawEnc.trim().length < 32) {
      if (isProd) {
        throw new Error('DELETION_ENCRYPTION_KEY ausente ou inválida (mínimo 32 caracteres) em produção.');
      }
      // eslint-disable-next-line no-console
      console.warn('DELETION_ENCRYPTION_KEY ausente/inválida; usando chave de desenvolvimento (insegura, apenas dev).');
      this.encryptionKey = 'dev-insecure-deletion-encryption-key-change-in-prod-0000000000000000';
    } else {
      this.encryptionKey = rawEnc.trim();
    }
    this.encryptionKeyVersion = (process.env.DELETION_ACTIVE_ENCRYPTION_KEY_VERSION || 'aes-256-gcm-v1').trim();
    this.encryptionKeyRing.set(this.encryptionKeyVersion, this.encryptionKey);
    for (const [k, v] of Object.entries(process.env)) {
      if (k.startsWith('DELETION_ENCRYPTION_KEY_') && v && v.trim().length >= 32) {
        const ver = k.replace('DELETION_ENCRYPTION_KEY_', '').toLowerCase().replace(/_/g, '-');
        this.encryptionKeyRing.set(`aes-256-gcm-${ver}`, v.trim());
      }
    }
  }

  private hmacSubject(subjectType: string, subjectId: string, keyVersion?: string): string {
    const ver = keyVersion || this.hmacKeyVersion;
    const key = this.hmacKeyRing.get(ver) ?? this.hmacKey;
    return createHmac('sha256', key).update(`${subjectType}:${subjectId}`).digest('hex');
  }

  private encryptionKeyBuffer(version?: string): Buffer {
    const ver = version || this.encryptionKeyVersion;
    const key = this.encryptionKeyRing.get(ver) ?? this.encryptionKey;
    return createHash('sha256').update(key).digest();
  }

  keyForVersion(version: string): string | null {
    return this.hmacKeyRing.get(version) ?? null;
  }

  encryptionKeyForVersion(version: string): string | null {
    return this.encryptionKeyRing.get(version) ?? null;
  }

  private async isGlobalAdmin(userId: string): Promise<boolean> {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, active: true } });
    return !!u && u.active && u.role === 'SUPER_ADMIN';
  }

  private async authorizeSubject(userId: string, orgId: string | null, subjectType: string, subjectId: string) {
    const globalAdmin = await this.isGlobalAdmin(userId);

    if (subjectType === 'user_memory') {
      const mem = await this.prisma.userMemory.findUnique({ where: { id: subjectId } });
      if (!mem) throw new NotFoundException('Memória não encontrada.');
      if (!globalAdmin) {
        if (mem.ownerUserId !== userId) throw new ForbiddenException('Acesso negado.');
        // coerência de originOrgId com orgId fornecido pelo cliente
        if (orgId && mem.originOrgId && mem.originOrgId !== orgId) throw new ForbiddenException('Escopo inválido.');
        if (orgId && !mem.originOrgId) throw new ForbiddenException('Escopo inválido.');
      }
      return;
    }

    if (subjectType === 'org_memory') {
      const mem = await this.prisma.organizationMemory.findUnique({ where: { id: subjectId } });
      if (!mem) throw new NotFoundException('Memória não encontrada.');
      const resourceOrgId = mem.orgId;
      if (orgId && resourceOrgId && orgId !== resourceOrgId) throw new ForbiddenException('Escopo inválido.');
      if (orgId && !resourceOrgId) throw new ForbiddenException('Escopo inválido.');
      if (!globalAdmin) {
        if (!resourceOrgId) throw new ForbiddenException('Acesso negado.');
        await this.orgs.assertMembership(userId, resourceOrgId, 'ADMIN');
      }
      return;
    }

    if (subjectType === 'conversation') {
      const conv = await this.prisma.conversation.findUnique({ where: { id: subjectId } });
      if (!conv) throw new NotFoundException('Conversa não encontrada.');
      const resourceOrgId = conv.orgId;
      if (orgId && resourceOrgId && orgId !== resourceOrgId) throw new ForbiddenException('Escopo inválido.');
      if (orgId && !resourceOrgId) throw new ForbiddenException('Escopo inválido.');
      const isOwner = conv.userId === userId;
      if (!globalAdmin && !isOwner) {
        if (!resourceOrgId) throw new ForbiddenException('Acesso negado.');
        await this.orgs.assertMembership(userId, resourceOrgId, 'ADMIN');
      }
      // owner allowed even without admin
      if (!globalAdmin && isOwner) return;
      return;
    }

    if (subjectType === 'document') {
      const doc = await this.prisma.document.findUnique({ where: { id: subjectId } });
      if (!doc) throw new NotFoundException('Documento não encontrado.');
      const resourceOrgId = doc.orgId;
      if (orgId && resourceOrgId && orgId !== resourceOrgId) throw new ForbiddenException('Escopo inválido.');
      if (orgId && !resourceOrgId) throw new ForbiddenException('Escopo inválido.');
      if (!globalAdmin) {
        if (!resourceOrgId) throw new ForbiddenException('Acesso negado.');
        await this.orgs.assertMembership(userId, resourceOrgId, 'ADMIN');
      }
      return;
    }

    throw new ForbiddenException(`Tipo de sujeito não suportado: ${subjectType}`);
  }

  async requestDeletion(actorUserId: string, orgId: string | null, subjectType: string, subjectId: string, reason?: string) {
    await this.authorizeSubject(actorUserId, orgId, subjectType, subjectId);
    const effectiveOrgId = orgId ?? (await this.inferOrgId(subjectType, subjectId));
    const hmacVersion = this.hmacKeyVersion;
    const subjectHash = this.hmacSubject(subjectType, subjectId, hmacVersion);
    const encryptionVersion = this.encryptionKeyVersion;
    const subjectRef = this.encryptSubject(subjectId, encryptionVersion);
    const req = await this.prisma.$transaction(async (tx) => {
      const r = await tx.deletionRequest.create({
        data: {
          subjectType,
          subjectHash,
          subjectRef,
          subjectRefKeyVersion: encryptionVersion,
          subjectHashKeyVersion: hmacVersion,
          requesterUserId: actorUserId,
          orgId: effectiveOrgId,
          reason: reason ?? null,
          status: 'pending',
        },
      });
      await this.audit.log({ orgId: effectiveOrgId, action: 'deletion.request', resourceType: subjectType, resourceId: subjectId, actorUserId, actorType: 'user', metadata: { deletionRequestId: r.id } }, tx);
      return r;
    });
    // process immediately; failures are persisted and can be retried
    try {
      await this.processAttempt(req.id, subjectType, subjectId, effectiveOrgId, actorUserId, subjectHash);
    } catch (e) {
      // request already marked failed
    }
    return this.prisma.deletionRequest.findUnique({ where: { id: req.id } }) as any;
  }

  private async claim(requestId: string): Promise<boolean> {
    const threshold = new Date(Date.now() - ABANDONED_MS);
    const res = await this.prisma.deletionRequest.updateMany({
      where: {
        id: requestId,
        OR: [
          { status: 'pending' },
          { status: 'failed' },
          { status: 'processing', processingStartedAt: { lt: threshold } },
        ],
      },
      data: { status: 'processing', processingStartedAt: new Date(), attempts: { increment: 1 }, lastError: null },
    });
    return res.count === 1;
  }

  private async processAttempt(requestId: string, subjectType: string, subjectId: string, orgId: string | null, actorUserId: string, expectedHash?: string) {
    const req = await this.prisma.deletionRequest.findUnique({ where: { id: requestId } });
    if (!req) throw new NotFoundException('Solicitação não encontrada.');
    if (req.status === 'completed') return;
    if (expectedHash && req.subjectHash !== expectedHash) throw new ForbiddenException('Integridade inválida.');

    // revalidar autorização antes do processamento
    await this.authorizeSubject(actorUserId, orgId, subjectType, subjectId);

    const claimed = await this.claim(requestId);
    if (!claimed) throw new ConflictException('Solicitação não disponível para processamento.');

    try {
      await this.prisma.$transaction(async (tx) => {
        await this.purge(tx, subjectType, subjectId);
        await this.verifyPurged(tx, subjectType, subjectId);

        const existingTomb = await tx.deletionTombstone.findFirst({ where: { deletionRequestId: requestId } });
        if (!existingTomb) {
          await tx.deletionTombstone.create({
            data: { deletionRequestId: requestId, subjectType, subjectHash: req.subjectHash, keyVersion: req.subjectHashKeyVersion || this.hmacKeyVersion },
          });
        }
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

  private encryptSubject(subjectId: string, version?: string): string {
    const ver = version || this.encryptionKeyVersion;
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKeyBuffer(ver), iv);
    const ct = Buffer.concat([cipher.update(subjectId, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, ct]).toString('base64');
  }

  private decryptSubject(ref: string, version?: string | null): { subjectId: string } {
    const buf = Buffer.from(ref, 'base64');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const ct = buf.subarray(28);
    const tryDecrypt = (key: Buffer) => {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    };
    try {
      return { subjectId: tryDecrypt(this.encryptionKeyBuffer(version || undefined)) };
    } catch (e) {
      // compatibilidade com registros antigos (versão ausente) criptografados com chave derivada legada
      if (!version) {
        try {
          const legacy = createHash('sha256').update(this.hmacKey).digest();
          return { subjectId: tryDecrypt(legacy) };
        } catch {
          throw e;
        }
      }
      throw e;
    }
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
      await tx.userMemory.deleteMany({ where: { id: subjectId } });
      return;
    }
    if (subjectType === 'org_memory') {
      await tx.memoryEmbedding.deleteMany({ where: { memoryId: subjectId } });
      await tx.memorySource.deleteMany({ where: { organizationMemoryId: subjectId } });
      await tx.memoryVersion.deleteMany({ where: { organizationMemoryId: subjectId } });
      await tx.organizationMemory.deleteMany({ where: { id: subjectId } });
      return;
    }
    if (subjectType === 'conversation') {
      await tx.message.deleteMany({ where: { conversationId: subjectId } });
      await tx.conversation.deleteMany({ where: { id: subjectId } });
      return;
    }
    if (subjectType === 'document') {
      await tx.chunk.deleteMany({ where: { documentId: subjectId } });
      await tx.document.deleteMany({ where: { id: subjectId } });
      return;
    }
    throw new ForbiddenException(`Tipo de sujeito não suportado para expurgo: ${subjectType}`);
  }

  private async verifyPurged(tx: any, subjectType: string, subjectId: string) {
    if (subjectType === 'user_memory') {
      const m = await tx.userMemory.count({ where: { id: subjectId } });
      const e = await tx.memoryEmbedding.count({ where: { memoryId: subjectId } });
      const s = await tx.memorySource.count({ where: { userMemoryId: subjectId } });
      const v = await tx.memoryVersion.count({ where: { userMemoryId: subjectId } });
      if (m > 0 || e > 0 || s > 0 || v > 0) throw new Error('Expurgo incompleto: registros relacionados permanecem.');
      return;
    }
    if (subjectType === 'org_memory') {
      const m = await tx.organizationMemory.count({ where: { id: subjectId } });
      const e = await tx.memoryEmbedding.count({ where: { memoryId: subjectId } });
      const s = await tx.memorySource.count({ where: { organizationMemoryId: subjectId } });
      const v = await tx.memoryVersion.count({ where: { organizationMemoryId: subjectId } });
      if (m > 0 || e > 0 || s > 0 || v > 0) throw new Error('Expurgo incompleto: registros relacionados permanecem.');
      return;
    }
    if (subjectType === 'conversation') {
      const c = await tx.conversation.count({ where: { id: subjectId } });
      const m = await tx.message.count({ where: { conversationId: subjectId } });
      if (c > 0 || m > 0) throw new Error('Expurgo incompleto: registros relacionados permanecem.');
      return;
    }
    if (subjectType === 'document') {
      const d = await tx.document.count({ where: { id: subjectId } });
      const ch = await tx.chunk.count({ where: { documentId: subjectId } });
      if (d > 0 || ch > 0) throw new Error('Expurgo incompleto: registros relacionados permanecem.');
      return;
    }
  }

  async processRequest(actorUserId: string, id: string) {
    const req = await this.prisma.deletionRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Solicitação não encontrada.');
    if (req.status === 'completed') {
      await this.authorizeByRequest(actorUserId, req);
      return req;
    }
    await this.authorizeByRequest(actorUserId, req);
    if (!req.subjectRef) throw new ForbiddenException('Reprocessamento indisponível: referência ausente.');
    const version = req.subjectRefKeyVersion;
    const { subjectId } = this.decryptSubject(req.subjectRef, version);
    const hmacVersion = req.subjectHashKeyVersion || undefined;
    const expectedHash = this.hmacSubject(req.subjectType, subjectId, hmacVersion);
    if (expectedHash !== req.subjectHash) throw new ForbiddenException('Integridade inválida.');
    // revalidate authorization against real resource + requester
    await this.authorizeSubject(actorUserId, req.orgId, req.subjectType, subjectId);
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
        // for user_memory, validate ownership via subject if possible
      }
    }
    // Revalidate resource-level ownership for user_memory when subjectRef available
    if (req.subjectType === 'user_memory' && req.subjectRef) {
      try {
        const { subjectId } = this.decryptSubject(req.subjectRef, req.subjectRefKeyVersion);
        const mem = await this.prisma.userMemory.findUnique({ where: { id: subjectId } });
        if (mem && !await this.isGlobalAdmin(actorUserId)) {
          if (mem.ownerUserId !== actorUserId && mem.ownerUserId !== req.requesterUserId) {
            throw new ForbiddenException('Acesso negado.');
          }
        }
      } catch {
        // ignore decryption errors here; processAttempt will handle
      }
    }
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
      return this.prisma.deletionRequest.findMany({ where: { requesterUserId: actorUserId }, orderBy: { createdAt: 'desc' }, take: 200 });
    }
    return this.prisma.deletionRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
  }
}
