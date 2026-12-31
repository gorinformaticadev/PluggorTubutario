import type { PrismaService } from '../prisma/prisma.service';
import { issueApplicationCredential, verifyApplicationCredential, type ApplicationCredentialRecord } from './application-credentials';

interface CredentialRow {
  id: string;
  applicationId: string;
  orgId: string;
  secretHash: string;
  active: boolean | number;
  expiresAt: Date | string | null;
}

/** Normalized credential adapter. Do not enable before migration/backfill verification.
 * No raw token is persisted and no Setting fallback is performed.
 */
export class NormalizedApplicationCredentials {
  constructor(private readonly prisma: PrismaService) {}

  async issue(applicationId: string, orgId: string, expiresAt: Date): Promise<{ token: string; id: string }> {
    const issued = issueApplicationCredential(applicationId, orgId, expiresAt);
    const record = issued.record;
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { status: true } });
    if (org?.status !== 'active') throw new Error('Organization unavailable');
    await this.prisma.$executeRaw`INSERT INTO "PlugorApplicationCredential" ("id", "applicationId", "orgId", "secretHash", "active", "expiresAt") VALUES (${record.id}, ${record.applicationId}, ${record.orgId}, ${record.secretHash}, ${true}, ${record.expiresAt})`;
    return { token: issued.token, id: record.id };
  }

  async authenticate(token: string): Promise<{ applicationId: string; orgId: string; credentialId: string } | null> {
    const match = /^pai_([a-f0-9]{24})\.([a-f0-9]{64})$/.exec(token);
    if (!match) return null;
    const rows = await this.prisma.$queryRaw<CredentialRow[]>`SELECT "id", "applicationId", "orgId", "secretHash", "active", "expiresAt" FROM "PlugorApplicationCredential" WHERE "id" = ${match[1]} LIMIT 1`;
    const row = rows[0];
    if (!row || row.id !== match[1] || !row.applicationId || !row.orgId) return null;
    const expiry = row.expiresAt === null ? null : new Date(row.expiresAt);
    if (expiry && !Number.isFinite(expiry.getTime())) return null;
    const record: ApplicationCredentialRecord = {
      id: row.id, applicationId: row.applicationId, orgId: row.orgId,
      secretHash: row.secretHash, active: row.active === true || row.active === 1, expiresAt: expiry,
    };
    if (!verifyApplicationCredential(token, record)) return null;
    const org = await this.prisma.organization.findUnique({ where: { id: record.orgId }, select: { status: true } });
    if (org?.status !== 'active') return null;
    return { applicationId: record.applicationId, orgId: record.orgId, credentialId: record.id };
  }

  async revoke(id: string, orgId: string): Promise<boolean> {
    if (!/^[a-f0-9]{24}$/.test(id) || !orgId) return false;
    const count = await this.prisma.$executeRaw`UPDATE "PlugorApplicationCredential" SET "active" = ${false} WHERE "id" = ${id} AND "orgId" = ${orgId} AND "active" = ${true}`;
    return count > 0;
  }

  async list(orgId: string): Promise<{ id: string; applicationId: string; active: boolean; expiresAt: string | null }[]> {
    if (!orgId) throw new Error('Invalid organization');
    const rows = await this.prisma.$queryRaw<Array<Pick<CredentialRow, 'id' | 'applicationId' | 'active' | 'expiresAt'>>>`
      SELECT "id", "applicationId", "active", "expiresAt"
      FROM "PlugorApplicationCredential" WHERE "orgId" = ${orgId}
      ORDER BY "createdAt" DESC LIMIT 500
    `;
    return rows.flatMap((row) => {
      if (!row.id || !row.applicationId) return [];
      const expiresAt = row.expiresAt === null ? null : new Date(row.expiresAt);
      if (expiresAt && !Number.isFinite(expiresAt.getTime())) return [];
      return [{
        id: row.id,
        applicationId: row.applicationId,
        active: row.active === true || row.active === 1,
        expiresAt: expiresAt?.toISOString() ?? null,
      }];
    });
  }
}
