import type { PrismaService } from '../prisma/prisma.service';

/** Explicit document-to-agent assignment. No implicit access to other agents'
 * knowledge, even when documents belong to the same organization.
 */
export class AgentKnowledgeAccess {
  constructor(private readonly prisma: PrismaService) {}

  private key(agentId: string, orgId: string, documentId: string): string {
    if (!/^[a-z][a-z0-9_-]{1,63}$/.test(agentId) || !orgId || !documentId) throw new Error('Invalid assignment');
    return `plugorai:knowledge:${orgId}:${agentId}:${documentId}`;
  }

  async allowDocument(agentId: string, orgId: string, documentId: string): Promise<void> {
    const key = this.key(agentId, orgId, documentId);
    const doc = await this.prisma.document.findFirst({ where: { id: documentId, status: 'ready', OR: [{ orgId }, { orgId: null }] } });
    if (!doc) throw new Error('Document unavailable in organization');
    await this.prisma.setting.upsert({ where: { key }, create: { key, value: 'enabled' }, update: { value: 'enabled' } });
  }

  /** Revocation is fail-closed and effective on the next lookup. */
  async revokeDocument(agentId: string, orgId: string, documentId: string): Promise<void> {
    const key = this.key(agentId, orgId, documentId);
    await this.prisma.setting.upsert({ where: { key }, create: { key, value: 'disabled' }, update: { value: 'disabled' } });
  }

  async listAssignments(agentId: string, orgId: string): Promise<{ documentId: string; enabled: boolean }[]> {
    const prefix = `plugorai:knowledge:${orgId}:${agentId}:`;
    const rows = await this.prisma.setting.findMany({
      where: { key: { startsWith: prefix }, value: { in: ['enabled', 'disabled'] } },
      select: { key: true, value: true },
    });
    return rows.flatMap((row) => {
      if (!row.key.startsWith(prefix)) return [];
      const documentId = row.key.slice(prefix.length);
      if (!documentId) return [];
      return [{ documentId, enabled: row.value === 'enabled' }];
    });
  }

  async filterChunks(agentId: string, orgId: string, chunkIds: readonly string[]): Promise<Set<string>> {
    if (!agentId || !orgId || chunkIds.length === 0) return new Set();
    const chunks = await this.prisma.chunk.findMany({
      where: { id: { in: [...chunkIds] }, document: { status: 'ready', OR: [{ orgId }, { orgId: null }] } },
      select: { id: true, documentId: true },
    });
    const docIds = [...new Set(chunks.map((c) => c.documentId))];
    const keys = docIds.map((id) => this.key(agentId, orgId, id));
    const allowed = await this.prisma.setting.findMany({ where: { key: { in: keys }, value: 'enabled' }, select: { key: true } });
    const allowedKeys = new Set(allowed.map((row) => row.key));
    return new Set(chunks.filter((chunk) => allowedKeys.has(this.key(agentId, orgId, chunk.documentId))).map((chunk) => chunk.id));
  }
}
