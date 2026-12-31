import type { PrismaService } from '../prisma/prisma.service';
import { issueApplicationCredential, verifyApplicationCredential, type ApplicationCredentialRecord } from './application-credentials';

/** Temporary credential persistence using existing Prisma Setting model.
 * Never stores the raw token. Provisioning must be restricted to platform admins.
 */
export class PrismaApplicationCredentials {
  constructor(private readonly prisma: PrismaService) {}

  async issue(applicationId: string, orgId: string, expiresAt: Date): Promise<{ token: string; id: string }> {
    const issued = issueApplicationCredential(applicationId, orgId, expiresAt);
    await this.prisma.setting.create({ data: { key: `plugorai:credential:${issued.record.id}`, value: JSON.stringify(issued.record) } });
    return { token: issued.token, id: issued.record.id };
  }

  async authenticate(token: string): Promise<{ applicationId: string; orgId: string; credentialId: string } | null> {
    const match = /^pai_([a-f0-9]{24})\.[a-f0-9]{64}$/.exec(token);
    if (!match) return null;
    const row = await this.prisma.setting.findUnique({ where: { key: `plugorai:credential:${match[1]}` } });
    if (!row) return null;
    let record: ApplicationCredentialRecord;
    try {
      const parsed = JSON.parse(row.value);
      record = { ...parsed, expiresAt: parsed.expiresAt ? new Date(parsed.expiresAt) : null };
      if (!record.applicationId || !record.orgId || !verifyApplicationCredential(token, record)) return null;
    } catch { return null; }
    const org = await this.prisma.organization.findUnique({ where: { id: record.orgId }, select: { status: true } });
    if (org?.status !== 'active') return null;
    return { applicationId: record.applicationId, orgId: record.orgId, credentialId: record.id };
  }

  async revoke(id: string): Promise<boolean> {
    const key = `plugorai:credential:${id}`;
    const row = await this.prisma.setting.findUnique({ where: { key } });
    if (!row) return false;
    const record = JSON.parse(row.value) as ApplicationCredentialRecord;
    await this.prisma.setting.update({ where: { key }, data: { value: JSON.stringify({ ...record, active: false }) } });
    return true;
  }
}
