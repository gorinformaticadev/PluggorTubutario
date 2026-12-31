import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/** Only the hash and public ID may be persisted. Return the secret once at creation. */
export interface ApplicationCredentialRecord {
  id: string;
  applicationId: string;
  orgId: string;
  secretHash: string;
  active: boolean;
  expiresAt: Date | null;
}

export interface IssuedApplicationCredential {
  token: string;
  record: ApplicationCredentialRecord;
}

const KEY_PREFIX = 'pai_';

export function issueApplicationCredential(applicationId: string, orgId: string, expiresAt: Date | null = null): IssuedApplicationCredential {
  if (!applicationId?.trim() || !orgId?.trim()) throw new Error('Application and organization are required');
  if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now())) throw new Error('Invalid expiry');
  const id = randomBytes(12).toString('hex');
  const secret = randomBytes(32).toString('hex');
  const salt = randomBytes(16).toString('hex');
  const digest = scryptSync(secret, salt, 32).toString('hex');
  return {
    token: `${KEY_PREFIX}${id}.${secret}`,
    record: { id, applicationId, orgId, secretHash: `${salt}:${digest}`, active: true, expiresAt },
  };
}

/** Authenticate only; agent authorization must be checked separately. */
export function verifyApplicationCredential(token: string, record: ApplicationCredentialRecord, now = new Date()): boolean {
  if (!record.active || (record.expiresAt && record.expiresAt.getTime() <= now.getTime())) return false;
  const match = /^pai_([a-f0-9]{24})\.([a-f0-9]{64})$/.exec(token);
  if (!match || match[1] !== record.id) return false;
  const [salt, digest] = record.secretHash.split(':');
  if (!/^[a-f0-9]{32}$/.test(salt ?? '') || !/^[a-f0-9]{64}$/.test(digest ?? '')) return false;
  const candidate = scryptSync(match[2], salt, 32);
  return timingSafeEqual(candidate, Buffer.from(digest, 'hex'));
}
