import type { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

const agentPattern = /^[a-z][a-z0-9_-]{1,63}$/;
type AssignmentRow = { documentId: string; enabled: boolean | number };

/** Normalized explicit per-agent grants; never falls back to Setting. */
export class NormalizedAgentKnowledgeAccess {
  constructor(private readonly prisma: PrismaService) {}

  private validate(agentId: string, orgId: string, documentId: string): void {
    if (!agentPattern.test(agentId) || !orgId?.trim() || !documentId?.trim()) throw new Error('Invalid document assignment');
  }

  async allowDocument(agentId: string, orgId: string, documentId: string): Promise<void> {
    this.validate(agentId, orgId, documentId);
    const doc = await this.prisma.document.findFirst({ where: { id: documentId, status: 'ready', OR: [{ orgId }, { orgId: null }] }, select: { id: true } });
    if (!doc) throw new Error('Document unavailable in organization');
    await this.prisma.$executeRaw`INSERT INTO "PlugorAgentDocument" ("id", "agentId", "orgId", "documentId", "enabled") VALUES (${randomUUID()}, ${agentId}, ${orgId}, ${documentId}, ${true}) ON CONFLICT ("agentId", "orgId", "documentId") DO UPDATE SET "enabled" = EXCLUDED."enabled"`;
  }

  async revokeDocument(agentId: string, orgId: string, documentId: string): Promise<void> {
    this.validate(agentId, orgId, documentId);
    await this.prisma.$executeRaw`UPDATE "PlugorAgentDocument" SET "enabled" = ${false} WHERE "agentId" = ${agentId} AND "orgId" = ${orgId} AND "documentId" = ${documentId}`;
  }

  async listAssignments(agentId: string, orgId: string): Promise<{ documentId: string; enabled: boolean }[]> {
    if (!agentPattern.test(agentId) || !orgId?.trim()) throw new Error('Invalid document assignment scope');
    const rows = await this.prisma.$queryRaw<AssignmentRow[]>`SELECT "documentId", "enabled" FROM "PlugorAgentDocument" WHERE "agentId" = ${agentId} AND "orgId" = ${orgId}`;
    return rows.map((row) => ({ documentId: row.documentId, enabled: row.enabled === true || row.enabled === 1 }));
  }

  async filterChunks(agentId: string, orgId: string, chunkIds: readonly string[]): Promise<Set<string>> {
    if (!agentPattern.test(agentId) || !orgId?.trim() || !chunkIds.length) return new Set();
    const chunks = await this.prisma.chunk.findMany({ where: { id: { in: [...new Set(chunkIds)] }, document: { status: 'ready', OR: [{ orgId }, { orgId: null }] } }, select: { id: true, documentId: true } });
    if (!chunks.length) return new Set();
    const documentIds = [...new Set(chunks.map((chunk) => chunk.documentId))];
    const rows = await this.prisma.$queryRaw<AssignmentRow[]>`SELECT "documentId", "enabled" FROM "PlugorAgentDocument" WHERE "agentId" = ${agentId} AND "orgId" = ${orgId} AND "documentId" IN (${Prisma.join(documentIds)})`;
    const allowed = new Set(rows.filter((row) => row.enabled === true || row.enabled === 1).map((row) => row.documentId));
    return new Set(chunks.filter((chunk) => allowed.has(chunk.documentId)).map((chunk) => chunk.id));
  }
}
