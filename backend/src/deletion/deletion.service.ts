import { Injectable, Logger, ForbiddenException, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { AuditService } from '../audit/audit.service';
import { createHmac, createCipheriv, createDecipheriv, randomBytes, randomUUID, createHash, timingSafeEqual } from 'crypto';

const ABANDONED_MS = 5 * 60 * 1000;
const HMAC_VERSION_PREFIX = 'hmac-sha256-';
const ENCRYPTION_VERSION_PREFIX = 'aes-256-gcm-';

class ReferenceValidationError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

function normalizeHmacVersion(value: string): string {
  const v = String(value ?? '').trim().toLowerCase().replace(/_/g, '-');
  if (!v) return `${HMAC_VERSION_PREFIX}v1`;
  return v.startsWith(HMAC_VERSION_PREFIX) ? v : `${HMAC_VERSION_PREFIX}${v}`;
}

function normalizeEncryptionVersion(value: string): string {
  const v = String(value ?? '').trim().toLowerCase().replace(/_/g, '-');
  if (!v) return `${ENCRYPTION_VERSION_PREFIX}v1`;
  return v.startsWith(ENCRYPTION_VERSION_PREFIX) ? v : `${ENCRYPTION_VERSION_PREFIX}${v}`;
}

@Injectable()
export class DeletionService {
  private readonly logger = new Logger('DeletionService');

  private readonly hmacKey: string;
  private readonly hmacKeyVersion: string;
  private readonly hmacKeyRing = new Map<string, string>();

  private readonly encryptionKey: string;
  private readonly encryptionKeyVersion: string;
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
    this.hmacKeyVersion = normalizeHmacVersion(process.env.DELETION_ACTIVE_KEY_VERSION || 'hmac-sha256-v1');
    for (const [k, v] of Object.entries(process.env)) {
      if (k.startsWith('DELETION_HMAC_KEY_') && v && v.trim().length >= 32) {
        const ver = normalizeHmacVersion(k.slice('DELETION_HMAC_KEY_'.length));
        this.hmacKeyRing.set(ver, v.trim());
      }
    }
    this.hmacKeyRing.set(this.hmacKeyVersion, this.hmacKey);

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
    this.encryptionKeyVersion = normalizeEncryptionVersion(process.env.DELETION_ACTIVE_ENCRYPTION_KEY_VERSION || 'aes-256-gcm-v1');
    for (const [k, v] of Object.entries(process.env)) {
      if (k.startsWith('DELETION_ENCRYPTION_KEY_') && v && v.trim().length >= 32) {
        const ver = normalizeEncryptionVersion(k.slice('DELETION_ENCRYPTION_KEY_'.length));
        this.encryptionKeyRing.set(ver, v.trim());
      }
    }
    this.encryptionKeyRing.set(this.encryptionKeyVersion, this.encryptionKey);
  }

  private hmacKeyFor(version?: string | null): string {
    const ver = version ? normalizeHmacVersion(version) : this.hmacKeyVersion;
    const key = this.hmacKeyRing.get(ver);
    if (!key) {
      throw new Error(`Versão de chave HMAC indisponível: ${ver}`);
    }
    return key;
  }

  private encryptionKeyFor(version?: string | null): string {
    const ver = version ? normalizeEncryptionVersion(version) : this.encryptionKeyVersion;
    const key = this.encryptionKeyRing.get(ver);
    if (!key) {
      throw new Error(`Versão de chave de criptografia indisponível: ${ver}`);
    }
    return key;
  }

  private hmacSubject(subjectType: string, subjectId: string, keyVersion?: string | null): string {
    const key = this.hmacKeyFor(keyVersion);
    return createHmac('sha256', key).update(`${subjectType}:${subjectId}`).digest('hex');
  }

  private encryptionKeyBuffer(version?: string | null): Buffer {
    const key = this.encryptionKeyFor(version);
    return createHash('sha256').update(key).digest();
  }

  keyForVersion(version: string): string | null {
    return this.hmacKeyRing.get(normalizeHmacVersion(version)) ?? null;
  }

  encryptionKeyForVersion(version: string): string | null {
    return this.encryptionKeyRing.get(normalizeEncryptionVersion(version)) ?? null;
  }

  private async isGlobalAdmin(userId: string, client: any = this.prisma): Promise<boolean> {
    const u = await client.user.findUnique({ where: { id: userId }, select: { role: true, active: true } });
    return !!u && u.active && u.role === 'SUPER_ADMIN';
  }

  /**
   * Autorização sobre o recurso real (subjectType/subjectId).
   * Lança NotFoundException se o recurso não existir, salvo allowMissing=true.
   * Nunca usa orgId ou requesterUserId como substituto da propriedade/escopo real.
   */
  private async authorizeResource(
    userId: string,
    orgId: string | null,
    subjectType: string,
    subjectId: string,
    isRequester: boolean,
    globalAdmin: boolean,
    allowMissing: boolean,
    client: any = this.prisma,
  ): Promise<void> {
    if (subjectType === 'user_memory') {
      const mem = await client.userMemory.findUnique({ where: { id: subjectId } });
      if (!mem) {
        if (!allowMissing) throw new NotFoundException('Memória não encontrada.');
        return this.authorizeMissingResource(userId, orgId, subjectType, isRequester, globalAdmin, client);
      }
      // Memória pessoal: membership organizacional não substitui propriedade.
      if (orgId && mem.originOrgId && mem.originOrgId !== orgId) throw new ForbiddenException('Escopo inválido.');
      if (orgId && !mem.originOrgId) throw new ForbiddenException('Escopo inválido.');
      if (globalAdmin) return;
      if (mem.ownerUserId === userId) return;
      throw new ForbiddenException('Acesso negado.');
    }

    if (subjectType === 'org_memory') {
      const mem = await client.organizationMemory.findUnique({ where: { id: subjectId } });
      if (!mem) {
        if (!allowMissing) throw new NotFoundException('Memória não encontrada.');
        return this.authorizeMissingResource(userId, orgId, subjectType, isRequester, globalAdmin, client);
      }
      if (orgId !== null && orgId !== mem.orgId) throw new ForbiddenException('Escopo inválido.');
      if (globalAdmin) return;
      // Recurso organizacional exige ADMIN da organização real e escopo declarado.
      if (orgId === null) throw new ForbiddenException('Escopo inválido.');
      await this.orgs.assertMembership(userId, mem.orgId, 'ADMIN', client);
      return;
    }

    if (subjectType === 'conversation') {
      const conv = await client.conversation.findUnique({ where: { id: subjectId } });
      if (!conv) {
        if (!allowMissing) throw new NotFoundException('Conversa não encontrada.');
        return this.authorizeMissingResource(userId, orgId, subjectType, isRequester, globalAdmin, client);
      }
      if (orgId !== null && orgId !== (conv.orgId ?? null)) throw new ForbiddenException('Escopo inválido.');
      if (globalAdmin) return;
      if (conv.userId === userId) return;
      if (!conv.orgId) throw new ForbiddenException('Acesso negado.');
      if (orgId === null) throw new ForbiddenException('Escopo inválido.');
      await this.orgs.assertMembership(userId, conv.orgId, 'ADMIN', client);
      return;
    }

    if (subjectType === 'document') {
      const doc = await client.document.findUnique({ where: { id: subjectId } });
      if (!doc) {
        if (!allowMissing) throw new NotFoundException('Documento não encontrado.');
        return this.authorizeMissingResource(userId, orgId, subjectType, isRequester, globalAdmin, client);
      }
      if (orgId !== null && orgId !== (doc.orgId ?? null)) throw new ForbiddenException('Escopo inválido.');
      if (globalAdmin) return;
      if (!doc.orgId || orgId === null) throw new ForbiddenException('Acesso negado.');
      await this.orgs.assertMembership(userId, doc.orgId, 'ADMIN', client);
      return;
    }

    throw new ForbiddenException(`Tipo de sujeito não suportado: ${subjectType}`);
  }

  private async authorizeMissingResource(
    userId: string,
    orgId: string | null,
    subjectType: string,
    isRequester: boolean,
    globalAdmin: boolean,
    client: any = this.prisma,
  ): Promise<void> {
    if (globalAdmin) return;
    if (subjectType === 'user_memory') {
      if (isRequester) return;
      throw new ForbiddenException('Acesso negado.');
    }
    if (subjectType === 'conversation') {
      if (isRequester) return;
      if (orgId) {
        await this.orgs.assertMembership(userId, orgId, 'ADMIN', client);
        return;
      }
      throw new ForbiddenException('Acesso negado.');
    }
    if (subjectType === 'org_memory' || subjectType === 'document') {
      if (!orgId) throw new ForbiddenException('Acesso negado.');
      await this.orgs.assertMembership(userId, orgId, 'ADMIN', client);
      return;
    }
    throw new ForbiddenException('Acesso negado.');
  }

  private async authorizeSubject(
    userId: string,
    orgId: string | null,
    subjectType: string,
    subjectId: string,
    client: any = this.prisma,
  ) {
    const globalAdmin = await this.isGlobalAdmin(userId, client);
    await this.authorizeResource(userId, orgId, subjectType, subjectId, false, globalAdmin, false, client);
  }

  async requestDeletion(actorUserId: string, orgId: string | null, subjectType: string, subjectId: string, reason?: string) {
    const allowedTypes = ['user_memory', 'org_memory', 'conversation', 'document'];
    if (typeof subjectType !== 'string' || !allowedTypes.includes(subjectType)) {
      throw new BadRequestException('Tipo de sujeito inválido.');
    }
    if (typeof subjectId !== 'string' || !subjectId.trim() || subjectId.length > 200) {
      throw new BadRequestException('Identificador do sujeito inválido.');
    }
    if (orgId !== null && orgId !== undefined && (typeof orgId !== 'string' || orgId.length > 100)) {
      throw new BadRequestException('orgId inválido.');
    }
    if (reason !== undefined && reason !== null && (typeof reason !== 'string' || reason.length > 1000)) {
      throw new BadRequestException('Motivo inválido ou muito longo.');
    }
    // Escopo efetivo: usa o orgId informado (validado contra o recurso real) ou infere do recurso.
    const effectiveOrgId = orgId ?? (await this.inferOrgId(subjectType, subjectId));
    await this.authorizeSubject(actorUserId, effectiveOrgId, subjectType, subjectId);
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
    // process immediately; processing failures are persisted and can be retried
    try {
      await this.processAttempt(req.id, subjectType, subjectId, effectiveOrgId, actorUserId, subjectHash);
    } catch (e: any) {
      if (this.isControlFlowError(e)) {
        // Erro de autorização/controle não é falha técnica de processamento.
        throw e;
      }
      this.logger.warn(`Solicitação ${req.id}: processamento inicial não concluído (${this.sanitizeError(e?.message)}).`);
    }
    const persisted = await this.prisma.deletionRequest.findUnique({ where: { id: req.id } });
    if (!persisted) throw new NotFoundException('Solicitação não encontrada.');
    // Não alterar o estado de outra execução: cada execução só grava com o próprio token.
    return this.present(persisted);
  }

  private isControlFlowError(e: any): boolean {
    return (
      e instanceof ForbiddenException ||
      e instanceof NotFoundException ||
      e instanceof ConflictException
    );
  }

  /**
   * Persiste falha técnica anterior ao claim de forma condicional.
   * Espelha as condições de elegibilidade do claim: nunca altera solicitação
   * em processing ativo de outra execução nem completed.
   * Se o próprio banco impedir a persistência, apenas registra log; a
   * recuperação ocorre por retry/lease (limitação documentada).
   */
  private async recordPreClaimFailure(requestId: string, error: unknown, actorUserId?: string): Promise<boolean> {
    const msg = this.sanitizeError(error instanceof Error ? error.message : String(error));
    this.logger.warn(`Solicitação ${requestId}: falha técnica antes do claim (${msg}).`);
    const threshold = new Date(Date.now() - ABANDONED_MS);
    let updatedCount = 0;
    try {
      const updated = await this.prisma.deletionRequest.updateMany({
        where: {
          id: requestId,
          OR: [
            { status: 'pending' },
            { status: 'failed' },
            { status: 'processing', processingStartedAt: { lt: threshold } },
            { status: 'processing', processingStartedAt: null },
          ],
        },
        data: { status: 'failed', lastError: msg, processingToken: null, processingStartedAt: null },
      });
      updatedCount = updated.count;
    } catch (persistErr: any) {
      this.logger.error(
        `Solicitação ${requestId}: não foi possível persistir falha pré-claim (${this.sanitizeError(persistErr?.message)}). Recuperação ocorrerá por retry/lease.`,
      );
      return false;
    }
    if (updatedCount === 1) {
      let meta: { orgId: string | null; subjectType: string } = { orgId: null, subjectType: 'DeletionRequest' };
      try {
        const current = await this.prisma.deletionRequest.findUnique({
          where: { id: requestId },
          select: { orgId: true, subjectType: true },
        });
        if (current) meta = { orgId: current.orgId ?? null, subjectType: current.subjectType };
      } catch (readErr: any) {
        this.logger.warn(`Solicitação ${requestId}: metadados indisponíveis para auditoria pré-claim (${this.sanitizeError(readErr?.message)}).`);
      }
      try {
        await this.audit.log({
          orgId: meta.orgId,
          action: 'deletion.failed',
          resourceType: meta.subjectType,
          resourceId: requestId,
          actorUserId: actorUserId ?? null,
          actorType: 'system',
          metadata: { deletionRequestId: requestId, stage: 'pre_claim', error: msg },
        });
      } catch (auditErr: any) {
        this.logger.warn(`Solicitação ${requestId}: auditoria pré-claim não registrada (${this.sanitizeError(auditErr?.message)}).`);
      }
      return true;
    }
    return false;
  }

  private async releaseClaim(
    requestId: string,
    token: string,
    previousStatus: string,
    previousLastError: string | null,
  ) {
    // Condicional ao token: nunca altera execução concorrente.
    await this.prisma.deletionRequest.updateMany({
      where: { id: requestId, status: 'processing', processingToken: token },
      data: {
        status: previousStatus,
        lastError: previousLastError,
        processingToken: null,
        processingStartedAt: null,
        attempts: { decrement: 1 },
      },
    });
  }

  private async claim(requestId: string): Promise<string | null> {
    const token = randomUUID();
    const threshold = new Date(Date.now() - ABANDONED_MS);
    const res = await this.prisma.deletionRequest.updateMany({
      where: {
        id: requestId,
        OR: [
          { status: 'pending' },
          { status: 'failed' },
          { status: 'processing', processingStartedAt: { lt: threshold } },
          { status: 'processing', processingStartedAt: null },
        ],
      },
      data: {
        status: 'processing',
        processingStartedAt: new Date(),
        processingToken: token,
        attempts: { increment: 1 },
        lastError: null,
      },
    });
    return res.count === 1 ? token : null;
  }

  private async processAttempt(
    requestId: string,
    subjectType: string,
    subjectId: string,
    orgId: string | null,
    actorUserId: string,
    expectedHash?: string,
  ) {
    // ---- Fase 1: antes do claim (busca, integridade e autorização) ----
    let req: any;
    try {
      req = await this.prisma.deletionRequest.findUnique({ where: { id: requestId } });
      if (!req) throw new NotFoundException('Solicitação não encontrada.');
      if (req.status === 'completed') return;
      if (expectedHash && req.subjectHash !== expectedHash) throw new ForbiddenException('Integridade inválida.');

      // Autorização preliminar + revalidação sobre o recurso real antes do claim.
      const initial = await this.authorizeByRequest(actorUserId, req, { recordValidationFailure: false });
      if (!initial.subjectId || initial.subjectId !== subjectId) {
        throw new ForbiddenException('Integridade inválida.');
      }
    } catch (e: any) {
      if (this.isControlFlowError(e)) throw e;
      await this.recordPreClaimFailure(requestId, e, actorUserId);
      throw e;
    }

    // ---- Fase 2: aquisição do claim (updateMany atômico) ----
    let token: string | null;
    try {
      token = await this.claim(requestId);
    } catch (e: any) {
      if (this.isControlFlowError(e)) throw e;
      await this.recordPreClaimFailure(requestId, e, actorUserId);
      throw e;
    }
    if (!token) throw new ConflictException('Solicitação não disponível para processamento.');

    const previousStatus = req.status === 'failed' ? 'failed' : 'pending';
    const previousLastError = req.lastError ?? null;

    // ---- Fase 3: expurgo transacional (o claim está dentro do try/catch) ----
    try {
      await this.prisma.$transaction(async (tx) => {
        // Confirma o lease e renova o timestamp dentro da transação de expurgo.
        const owned = await tx.deletionRequest.updateMany({
          where: { id: requestId, status: 'processing', processingToken: token },
          data: { processingStartedAt: new Date() },
        });
        if (owned.count !== 1) throw new ConflictException('Lease de processamento perdido.');

        // Revalidar a solicitação, a autorização do ator e o membership organizacional
        // usando o cliente transacional (mesma transação do expurgo).
        const fresh = await tx.deletionRequest.findUnique({ where: { id: requestId } });
        if (!fresh) throw new ConflictException('Solicitação não encontrada.');
        if (expectedHash && fresh.subjectHash !== expectedHash) {
          throw new ForbiddenException('Integridade inválida.');
        }
        const auth = await this.authorizeByRequest(actorUserId, fresh, { recordValidationFailure: false }, tx);
        if (!auth.subjectId || auth.subjectId !== subjectId) {
          throw new ForbiddenException('Integridade inválida.');
        }

        await this.purge(tx, fresh.subjectType, auth.subjectId);
        await this.verifyPurged(tx, fresh.subjectType, auth.subjectId);

        // Unicidade de deletionRequestId em DeletionTombstone garante idempotência.
        await tx.deletionTombstone.upsert({
          where: { deletionRequestId: requestId },
          update: {},
          create: {
            deletionRequestId: requestId,
            subjectType: fresh.subjectType,
            subjectHash: fresh.subjectHash,
            keyVersion: fresh.subjectHashKeyVersion || this.hmacKeyVersion,
          },
        });

        const done = await tx.deletionRequest.updateMany({
          where: { id: requestId, status: 'processing', processingToken: token },
          data: { status: 'completed', completedAt: new Date(), lastError: null, processingToken: null },
        });
        if (done.count !== 1) throw new ConflictException('Lease de processamento perdido.');

        await this.audit.log(
          { orgId, action: 'deletion.complete', resourceType: fresh.subjectType, resourceId: auth.subjectId, actorUserId, actorType: 'user', metadata: { deletionRequestId: requestId } },
          tx,
        );
      });
    } catch (e: any) {
      if (e instanceof ForbiddenException) {
        // Erro de autorização não é convertido em falha de processamento.
        try {
          await this.releaseClaim(requestId, token, previousStatus, previousLastError);
        } catch (releaseErr: any) {
          this.logger.error(
            `Solicitação ${requestId}: não foi possível restaurar claim (${this.sanitizeError(releaseErr?.message)}). Recuperação ocorrerá por retry/lease.`,
          );
        }
        throw e;
      }
      if (e instanceof ConflictException) {
        // Lease perdido: não alterar o estado de outra execução.
        this.logger.warn(`Solicitação ${requestId}: ${this.sanitizeError(e?.message)}`);
        throw e;
      }
      const msg = this.sanitizeError(e?.message);
      let failedCount = 0;
      try {
        const failed = await this.prisma.deletionRequest.updateMany({
          where: { id: requestId, status: 'processing', processingToken: token },
          data: { status: 'failed', lastError: msg, processingToken: null },
        });
        failedCount = failed.count;
      } catch (persistErr: any) {
        this.logger.error(
          `Solicitação ${requestId}: não foi possível persistir falha pós-claim (${this.sanitizeError(persistErr?.message)}). Recuperação ocorrerá por retry/lease.`,
        );
        throw e;
      }
      if (failedCount === 1) {
        try {
          await this.audit.log({
            orgId,
            action: 'deletion.failed',
            resourceType: subjectType,
            resourceId: subjectId,
            actorUserId,
            actorType: 'user',
            metadata: { deletionRequestId: requestId, error: msg },
          });
        } catch (auditErr: any) {
          this.logger.warn(`Solicitação ${requestId}: auditoria de falha não registrada (${this.sanitizeError(auditErr?.message)}).`);
        }
      }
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
    if (typeof ref !== 'string' || ref.length < 16) throw new Error('referência inválida');
    const buf = Buffer.from(ref, 'base64');
    if (buf.length < 29) throw new Error('referência inválida');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const ct = buf.subarray(28);
    const tryDecrypt = (key: Buffer) => {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    };
    if (version) {
      // Versão declarada: usa exclusivamente a chave dessa versão (sem fallback silencioso).
      return { subjectId: tryDecrypt(this.encryptionKeyBuffer(version)) };
    }
    // Registro legado sem versão declarada: tenta a chave ativa e depois a derivação legada da chave HMAC.
    try {
      return { subjectId: tryDecrypt(this.encryptionKeyBuffer()) };
    } catch (e) {
      try {
        const legacy = createHash('sha256').update(this.hmacKey).digest();
        return { subjectId: tryDecrypt(legacy) };
      } catch {
        throw e;
      }
    }
  }

  private safeEqual(a: string, b: string): boolean {
    const ba = Buffer.from(a, 'utf8');
    const bb = Buffer.from(b, 'utf8');
    if (ba.length !== bb.length) return false;
    return timingSafeEqual(ba, bb);
  }

  private validateRequestReference(req: any): string {
    if (!req.subjectRef || typeof req.subjectRef !== 'string') {
      throw new ReferenceValidationError('referencia ausente');
    }
    let subjectId: string;
    try {
      subjectId = this.decryptSubject(req.subjectRef, req.subjectRefKeyVersion).subjectId;
    } catch (e: any) {
      const msg = String(e?.message ?? '');
      if (msg.includes('criptografia indisponível')) {
        throw new ReferenceValidationError('chave de criptografia indisponivel');
      }
      throw new ReferenceValidationError('falha ao decifrar referencia');
    }
    if (!subjectId) throw new ReferenceValidationError('referencia invalida');
    let expected: string;
    try {
      expected = this.hmacSubject(req.subjectType, subjectId, req.subjectHashKeyVersion || undefined);
    } catch {
      throw new ReferenceValidationError('versao de chave hmac indisponivel');
    }
    if (!req.subjectHash || !this.safeEqual(expected, String(req.subjectHash))) {
      throw new ReferenceValidationError('integridade do subjectHash invalida');
    }
    return subjectId;
  }

  private sanitizeValidationCode(code: string): string {
    const allowed = new Set([
      'referencia ausente',
      'referencia invalida',
      'falha ao decifrar referencia',
      'chave de criptografia indisponivel',
      'versao de chave hmac indisponivel',
      'integridade do subjectHash invalida',
    ]);
    return allowed.has(code) ? code : 'falha de validacao da solicitacao';
  }

  private async recordValidationFailure(req: any, code: string, actorUserId: string) {
    const safe = this.sanitizeValidationCode(code);
    this.logger.warn(`Solicitação ${req.id}: validação de referência falhou (${safe}).`);
    // Não sobrescrever solicitações em processamento por outra execução nem concluídas.
    const updated = await this.prisma.deletionRequest.updateMany({
      where: { id: req.id, status: { notIn: ['completed', 'processing'] } },
      data: { status: 'failed', lastError: safe, processingToken: null, attempts: { increment: 1 } },
    });
    if (updated.count === 1) {
      await this.audit.log({
        orgId: req.orgId ?? null,
        action: 'deletion.validation_failed',
        resourceType: req.subjectType,
        resourceId: req.id,
        actorUserId,
        actorType: 'user',
        metadata: { deletionRequestId: req.id, error: safe },
      });
    }
  }

  async processRequest(actorUserId: string, id: string) {
    let req: any;
    try {
      req = await this.prisma.deletionRequest.findUnique({ where: { id } });
    } catch (e: any) {
      if (this.isControlFlowError(e)) throw e;
      await this.recordPreClaimFailure(id, e, actorUserId);
      throw e;
    }
    if (!req) throw new NotFoundException('Solicitação não encontrada.');
    let auth: { subjectId: string | null };
    try {
      auth = await this.authorizeByRequest(actorUserId, req, { recordValidationFailure: true });
    } catch (e: any) {
      if (this.isControlFlowError(e)) throw e;
      await this.recordPreClaimFailure(id, e, actorUserId);
      throw e;
    }
    const { subjectId } = auth;
    if (req.status === 'completed') return this.present(req);
    if (!subjectId) throw new ForbiddenException('Reprocessamento indisponível: referência ausente.');
    await this.processAttempt(id, req.subjectType, subjectId, req.orgId, actorUserId, req.subjectHash);
    const finalReq = await this.prisma.deletionRequest.findUnique({ where: { id } });
    return this.present(finalReq);
  }

  /**
   * Autorização preliminar por metadados (por tipo de recurso), ANTES de
   * descriptografar/validar subjectRef e subjectHash.
   * - user_memory: requester ou SUPER_ADMIN (ADMIN de organização não).
   * - org_memory / document: ADMIN da organização correspondente ou SUPER_ADMIN.
   * - conversation: requester (proprietário) ou ADMIN da organização correspondente ou SUPER_ADMIN.
   */
  private async authorizeRequestMetadata(
    actorUserId: string,
    subjectType: string,
    reqOrgId: string | null,
    isRequester: boolean,
    globalAdmin: boolean,
    client: any = this.prisma,
  ): Promise<void> {
    if (globalAdmin) return;
    if (subjectType === 'user_memory') {
      if (isRequester) return;
      throw new ForbiddenException('Acesso negado.');
    }
    if (subjectType === 'org_memory' || subjectType === 'document') {
      if (!reqOrgId) throw new ForbiddenException('Acesso negado.');
      await this.orgs.assertMembership(actorUserId, reqOrgId, 'ADMIN', client);
      return;
    }
    if (subjectType === 'conversation') {
      if (isRequester) return;
      if (!reqOrgId) throw new ForbiddenException('Acesso negado.');
      await this.orgs.assertMembership(actorUserId, reqOrgId, 'ADMIN', client);
      return;
    }
    throw new ForbiddenException('Tipo de sujeito não suportado.');
  }

  private async authorizeByRequest(
    actorUserId: string,
    req: any,
    options: { recordValidationFailure?: boolean } = {},
    client: any = this.prisma,
  ): Promise<{ subjectId: string | null }> {
    const globalAdmin = await this.isGlobalAdmin(actorUserId, client);
    const isRequester = req.requesterUserId === actorUserId;
    const reqOrgId = req.orgId ?? null;

    // 1) Autorização preliminar: ator não autorizado nunca valida/altera a solicitação.
    await this.authorizeRequestMetadata(actorUserId, req.subjectType, reqOrgId, isRequester, globalAdmin, client);

    // 2) Somente após autorização preliminar: validar subjectRef, descriptografia e HMAC.
    if (req.subjectRef) {
      let subjectId: string;
      try {
        subjectId = this.validateRequestReference(req);
      } catch (e: any) {
        const code = e instanceof ReferenceValidationError ? e.code : 'falha de validacao da solicitacao';
        if (options.recordValidationFailure) {
          await this.recordValidationFailure(req, code, actorUserId);
        } else {
          this.logger.warn(`Solicitação ${req.id}: validação de referência falhou (${this.sanitizeValidationCode(code)}).`);
        }
        throw new ForbiddenException('Não foi possível validar a solicitação de exclusão.');
      }
      // 3) Revalidar autorização sobre o recurso real e membership atual com o cliente informado.
      await this.authorizeResource(actorUserId, reqOrgId, req.subjectType, subjectId, isRequester, globalAdmin, true, client);
      return { subjectId };
    }

    // Sem subjectRef: autorização preliminar já validada; não é possível reprocessar.
    return { subjectId: null };
  }

  async getRequest(actorUserId: string, id: string) {
    const req = await this.prisma.deletionRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Solicitação não encontrada.');
    await this.authorizeByRequest(actorUserId, req);
    return this.present(req);
  }

  async completeRequest(actorUserId: string, id: string) {
    const req = await this.prisma.deletionRequest.findUnique({ where: { id } });
    if (!req) throw new NotFoundException('Solicitação não encontrada.');
    await this.authorizeByRequest(actorUserId, req);
    if (req.status !== 'completed') throw new ForbiddenException('Solicitação não foi processada com sucesso.');
    return this.present(req);
  }

  private present(req: any) {
    if (!req) return req;
    const { subjectRef, subjectHash, subjectRefKeyVersion, subjectHashKeyVersion, ...safe } = req;
    return safe;
  }

  async listRequests(actorUserId: string, orgId?: string) {
    const globalAdmin = await this.isGlobalAdmin(actorUserId);
    if (orgId) {
      if (!globalAdmin) {
        await this.orgs.assertMembership(actorUserId, orgId, 'ADMIN');
        const rows = await this.prisma.deletionRequest.findMany({
          where: {
            orgId,
            OR: [{ subjectType: { not: 'user_memory' } }, { requesterUserId: actorUserId }],
          },
          orderBy: { createdAt: 'desc' },
          take: 200,
        });
        return rows.map((r) => this.present(r));
      }
      const all = await this.prisma.deletionRequest.findMany({ where: { orgId }, orderBy: { createdAt: 'desc' }, take: 200 });
      return all.map((r) => this.present(r));
    }
    if (!globalAdmin) {
      const own = await this.prisma.deletionRequest.findMany({ where: { requesterUserId: actorUserId }, orderBy: { createdAt: 'desc' }, take: 200 });
      return own.map((r) => this.present(r));
    }
    const all = await this.prisma.deletionRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
    return all.map((r) => this.present(r));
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
    if (subjectType === 'conversation') {
      const c = await this.prisma.conversation.findUnique({ where: { id: subjectId }, select: { orgId: true } });
      return c?.orgId ?? null;
    }
    if (subjectType === 'document') {
      const d = await this.prisma.document.findUnique({ where: { id: subjectId }, select: { orgId: true } });
      return d?.orgId ?? null;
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
}
