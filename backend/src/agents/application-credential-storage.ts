import type { PrismaService } from '../prisma/prisma.service';
import { PrismaApplicationCredentials } from './prisma-application-credentials';
import { NormalizedApplicationCredentials } from './normalized-application-credentials';

export interface ApplicationCredentialStore {
  issue(applicationId: string, orgId: string, expiresAt: Date): Promise<{ token: string; id: string }>;
  authenticate(token: string): Promise<{ applicationId: string; orgId: string; credentialId: string } | null>;
  revoke(id: string, orgId: string): Promise<boolean>;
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
