import type { PrismaService } from '../prisma/prisma.service';
import { PrismaApplicationCredentials } from './prisma-application-credentials';
import { NormalizedApplicationCredentials } from './normalized-application-credentials';

export interface ApplicationCredentialStore {
  issue(applicationId: string, orgId: string, expiresAt: Date): Promise<{ token: string; id: string }>;
  authenticate(token: string): Promise<{ applicationId: string; orgId: string; credentialId: string } | null>;
  revoke(id: string, orgId: string): Promise<boolean>;
  list(orgId: string): Promise<{ id: string; applicationId: string; active: boolean; expiresAt: string | null }[]>;
}

/** Select one credential store only; no fallback across modes on failure. */
export function createApplicationCredentialStore(prisma: PrismaService): ApplicationCredentialStore {
  const mode = process.env.PLUGORAI_STORAGE_MODE ?? 'setting';
  if (mode === 'normalized') return new NormalizedApplicationCredentials(prisma);
  if (mode === 'setting') {
    const legacy = new PrismaApplicationCredentials(prisma);
    return {
      issue: (applicationId, orgId, expiresAt) => legacy.issue(applicationId, orgId, expiresAt),
      authenticate: (token) => legacy.authenticate(token),
      list: async (orgId) => {
        if (!orgId) throw new Error('Invalid organization');
        const rows = await prisma.setting.findMany({
          where: { key: { startsWith: 'plugorai:credential:' } },
          select: { key: true, value: true },
        });
        return rows.flatMap((row) => {
          try {
            const record = JSON.parse(row.value);
            if (row.key !== `plugorai:credential:${record.id}` || record.orgId !== orgId ||
                typeof record.applicationId !== 'string' || typeof record.active !== 'boolean' ||
                (record.expiresAt !== null && record.expiresAt !== undefined &&
                  !Number.isFinite(new Date(record.expiresAt).getTime()))) return [];
            return [{
              id: record.id,
              applicationId: record.applicationId,
              active: record.active,
              expiresAt: record.expiresAt ? new Date(record.expiresAt).toISOString() : null,
            }];
          } catch {
            return [];
          }
        });
      },
      revoke: async (id, orgId) => {
        if (!/^[a-f0-9]{24}$/.test(id) || !orgId) return false;
        const row = await prisma.setting.findUnique({ where: { key: `plugorai:credential:${id}` } });
        if (!row) return false;
        let stored: { orgId?: string };
        try { stored = JSON.parse(row.value); } catch { throw new Error('Invalid stored credential'); }
        if (stored.orgId !== orgId) return false;
        return legacy.revoke(id);
      },
    };
  }
  throw new Error('Invalid PLUGORAI_STORAGE_MODE');
}
