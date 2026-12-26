import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { AuditService } from '../audit/audit.service';

export type MemoryKind = 'episodic' | 'semantic';
export type ChangeType = 'create' | 'update' | 'correct' | 'merge' | 'supersede' | 'delete';

@Injectable()
export class MemoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orgs: OrganizationsService,
    private readonly audit: AuditService,
  ) {}

  private static readonly MEMORY_KINDS = ['episodic', 'semantic'];
  private static readonly SENSITIVITIES = ['normal', 'sensitive', 'restricted'];

  private validateText(value: unknown, field: string, maxLength: number, required = false): string | undefined {
    if (value === undefined || value === null) {
      if (required) throw new BadRequestException(`${field} é obrigatório.`);
      return undefined;
    }
    if (typeof value !== 'string') throw new BadRequestException(`${field} inválido.`);
    if (required && !value.trim()) throw new BadRequestException(`${field} é obrigatório.`);
    if (value.length > maxLength) throw new BadRequestException(`${field} excede ${maxLength} caracteres.`);
    return value;
  }

  private validateScore(value: unknown, field: string): number | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
      throw new BadRequestException(`${field} deve ser um número entre 0 e 1.`);
    }
    return value;
  }

  // ---- Memória pessoal (USER_PRIVATE) ----

  async createUserMemory(ownerUserId: string, data: {
    kind?: MemoryKind; category?: string; title?: string; content: string;
    canonicalKey?: string; confidence?: number; importance?: number; sensitivity?: string;
    originOrgId?: string; sourceConversationId?: string;
  }) {
    const content = this.validateText(data?.content, 'content', 50000, true) as string;
    if (data?.kind !== undefined && !MemoryService.MEMORY_KINDS.includes(data.kind)) {
      throw new BadRequestException('kind inválido.');
    }
    if (data?.sensitivity !== undefined && !MemoryService.SENSITIVITIES.includes(data.sensitivity)) {
      throw new BadRequestException('sensitivity inválido.');
    }
    const title = this.validateText(data?.title, 'title', 200);
    const category = this.validateText(data?.category, 'category', 100);
    const canonicalKey = this.validateText(data?.canonicalKey, 'canonicalKey', 200);
    const sourceConversationId = this.validateText(data?.sourceConversationId, 'sourceConversationId', 100);
    const originOrgId = this.validateText(data?.originOrgId, 'originOrgId', 100) ?? null;
    const confidence = this.validateScore(data?.confidence, 'confidence');
    const importance = this.validateScore(data?.importance, 'importance');
    if (originOrgId) {
      // Memória pessoal só pode declarar origem em organização da qual o dono é membro ativo.
      await this.orgs.assertMembership(ownerUserId, originOrgId, 'USER');
    }
    data = {
      ...data,
      content,
      title,
      category,
      canonicalKey,
      originOrgId: originOrgId ?? undefined,
      sourceConversationId,
      confidence,
      importance,
    };
    return this.prisma.$transaction(async (tx) => {
      const mem = await tx.userMemory.create({
        data: {
          ownerUserId,
          originOrgId: data.originOrgId ?? null,
          kind: data.kind ?? 'episodic',
          category: data.category ?? null,
          title: data.title ?? null,
          content: data.content,
          canonicalKey: data.canonicalKey ?? null,
          confidence: data.confidence ?? 0.5,
          importance: data.importance ?? 0.5,
          sensitivity: data.sensitivity ?? 'normal',
          sourceConversationId: data.sourceConversationId ?? null,
        },
      });
      const version = await tx.memoryVersion.create({
        data: {
          memoryId: mem.id,
          version: 1,
          content: data.content,
          changeType: 'create',
          actorType: 'user',
          ownerUserId,
          userMemoryId: mem.id,
        },
      });
      const updated = await tx.userMemory.update({ where: { id: mem.id }, data: { currentVersionId: version.id } });
      await this.audit.log({ orgId: data.originOrgId ?? null, action: 'memory.user.create', resourceType: 'UserMemory', resourceId: mem.id, actorUserId: ownerUserId, actorType: 'user' }, tx);
      return { ...updated, currentVersionId: version.id };
    });
  }

  async listUserMemories(ownerUserId: string, filters?: { kind?: string; status?: string }) {
    return this.prisma.userMemory.findMany({
      where: {
        ownerUserId,
        ...(filters?.kind ? { kind: filters.kind } : {}),
        ...(filters?.status ? { status: filters.status } : {}),
        deletedAt: null,
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async getUserMemory(ownerUserId: string, id: string) {
    const mem = await this.prisma.userMemory.findUnique({ where: { id } });
    if (!mem || mem.ownerUserId !== ownerUserId || mem.deletedAt) {
      throw new NotFoundException('Memória não encontrada.');
    }
    return mem;
  }

  async updateUserMemory(ownerUserId: string, id: string, data: { content?: string; title?: string; category?: string; importance?: number; confidence?: number }) {
    const contentPatch = this.validateText(data?.content, 'content', 50000);
    const titlePatch = this.validateText(data?.title, 'title', 200);
    const categoryPatch = this.validateText(data?.category, 'category', 100);
    const importance = this.validateScore(data?.importance, 'importance');
    const confidence = this.validateScore(data?.confidence, 'confidence');
    data = { ...data, content: contentPatch, title: titlePatch, category: categoryPatch, importance, confidence };
    return this.prisma.$transaction(async (tx) => {
      const mem = await tx.userMemory.findUnique({ where: { id } });
      if (!mem || mem.ownerUserId !== ownerUserId || mem.deletedAt) throw new NotFoundException('Memória não encontrada.');
      const newContent = data.content ?? mem.content;
      const lastVersion = await tx.memoryVersion.findFirst({ where: { userMemoryId: id }, orderBy: { version: 'desc' } });
      const nextVersion = (lastVersion?.version ?? 0) + 1;
      const version = await tx.memoryVersion.create({
        data: {
          memoryId: mem.id,
          version: nextVersion,
          content: newContent,
          changeType: 'update',
          actorType: 'user',
          ownerUserId,
          previousVersionId: lastVersion?.id ?? null,
          userMemoryId: mem.id,
        },
      });
      const updated = await tx.userMemory.update({
        where: { id },
        data: {
          content: newContent,
          title: data.title ?? mem.title,
          category: data.category ?? mem.category,
          importance: data.importance ?? mem.importance,
          confidence: data.confidence ?? mem.confidence,
          currentVersionId: version.id,
        },
      });
      await this.audit.log({ orgId: mem.originOrgId, action: 'memory.user.update', resourceType: 'UserMemory', resourceId: id, actorUserId: ownerUserId, actorType: 'user' }, tx);
      return updated;
    });
  }

  async deleteUserMemory(ownerUserId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const mem = await tx.userMemory.findUnique({ where: { id } });
      if (!mem || mem.ownerUserId !== ownerUserId || mem.deletedAt) throw new NotFoundException('Memória não encontrada.');
      await tx.userMemory.update({ where: { id }, data: { status: 'deleted', deletedAt: new Date() } });
      await this.audit.log({ orgId: mem.originOrgId, action: 'memory.user.delete', resourceType: 'UserMemory', resourceId: id, actorUserId: ownerUserId, actorType: 'user' }, tx);
      return { ok: true };
    });
  }

  async listVersions(ownerUserId: string, memoryId: string) {
    const mem = await this.getUserMemory(ownerUserId, memoryId);
    return this.prisma.memoryVersion.findMany({ where: { userMemoryId: mem.id }, orderBy: { version: 'asc' } });
  }

  // ---- Memória organizacional (ORGANIZATION) ----

  async createOrgMemory(userId: string, orgId: string, data: { title?: string; content: string }) {
    const content = this.validateText(data?.content, 'content', 50000, true) as string;
    const title = this.validateText(data?.title, 'title', 200);
    await this.orgs.assertMembership(userId, orgId, 'USER');
    return this.prisma.$transaction(async (tx) => {
      const mem = await tx.organizationMemory.create({
        data: { orgId, createdByUserId: userId, title: title ?? null, content },
      });
      const version = await tx.memoryVersion.create({
        data: {
          memoryId: mem.id,
          version: 1,
          content,
          changeType: 'create',
          actorType: 'user',
          ownerUserId: userId,
          organizationMemoryId: mem.id,
        },
      });
      const updated = await tx.organizationMemory.update({ where: { id: mem.id }, data: { currentVersionId: version.id } });
      await this.audit.log({ orgId, action: 'memory.org.create', resourceType: 'OrganizationMemory', resourceId: mem.id, actorUserId: userId, actorType: 'user' }, tx);
      return { ...updated, currentVersionId: version.id };
    });
  }

  async listOrgMemories(userId: string, orgId: string) {
    await this.orgs.assertMembership(userId, orgId, 'USER');
    return this.prisma.organizationMemory.findMany({ where: { orgId, deletedAt: null }, orderBy: { updatedAt: 'desc' } });
  }

  async getOrgMemory(userId: string, orgId: string, id: string) {
    await this.orgs.assertMembership(userId, orgId, 'USER');
    const mem = await this.prisma.organizationMemory.findUnique({ where: { id } });
    if (!mem || mem.orgId !== orgId || mem.deletedAt) throw new NotFoundException('Memória não encontrada.');
    return mem;
  }

  async updateOrgMemory(userId: string, orgId: string, id: string, data: { content?: string; title?: string }) {
    const contentPatch = this.validateText(data?.content, 'content', 50000);
    const titlePatch = this.validateText(data?.title, 'title', 200);
    data = { ...data, content: contentPatch, title: titlePatch };
    await this.orgs.assertMembership(userId, orgId, 'USER');
    return this.prisma.$transaction(async (tx) => {
      const mem = await tx.organizationMemory.findUnique({ where: { id } });
      if (!mem || mem.orgId !== orgId || mem.deletedAt) throw new NotFoundException('Memória não encontrada.');
      const newContent = data.content ?? mem.content;
      const lastVersion = await tx.memoryVersion.findFirst({ where: { organizationMemoryId: id }, orderBy: { version: 'desc' } });
      const nextVersion = (lastVersion?.version ?? 0) + 1;
      const version = await tx.memoryVersion.create({
        data: {
          memoryId: mem.id,
          version: nextVersion,
          content: newContent,
          changeType: 'update',
          actorType: 'user',
          ownerUserId: userId,
          previousVersionId: lastVersion?.id ?? null,
          organizationMemoryId: mem.id,
        },
      });
      const updated = await tx.organizationMemory.update({
        where: { id },
        data: { content: newContent, title: data.title ?? mem.title, currentVersionId: version.id },
      });
      await this.audit.log({ orgId, action: 'memory.org.update', resourceType: 'OrganizationMemory', resourceId: id, actorUserId: userId, actorType: 'user' }, tx);
      return updated;
    });
  }

  async deleteOrgMemory(userId: string, orgId: string, id: string) {
    await this.orgs.assertMembership(userId, orgId, 'ADMIN');
    return this.prisma.$transaction(async (tx) => {
      const mem = await tx.organizationMemory.findUnique({ where: { id } });
      if (!mem || mem.orgId !== orgId || mem.deletedAt) throw new NotFoundException('Memória não encontrada.');
      await tx.organizationMemory.update({ where: { id }, data: { status: 'deleted', deletedAt: new Date() } });
      await this.audit.log({ orgId, action: 'memory.org.delete', resourceType: 'OrganizationMemory', resourceId: id, actorUserId: userId, actorType: 'user' }, tx);
      return { ok: true };
    });
  }
}
