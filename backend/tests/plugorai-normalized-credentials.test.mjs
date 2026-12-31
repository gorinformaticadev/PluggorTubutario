import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NormalizedApplicationCredentials } from '../dist/agents/normalized-application-credentials.js';
import { issueApplicationCredential } from '../dist/agents/application-credentials.js';

test('normalized credentials deny malformed tokens before database access', async () => {
  let called = false;
  const repo = new NormalizedApplicationCredentials({ $queryRaw: async () => { called = true; return []; } });
  assert.equal(await repo.authenticate('not-a-token'), null);
  assert.equal(called, false);
});

test('normalized credentials verify hash, expiration and active organization', async () => {
  const issued = issueApplicationCredential('app1', 'org1', new Date(Date.now() + 60000));
  const prisma = {
    $queryRaw: async () => [issued.record],
    organization: { findUnique: async () => ({ status: 'active' }) },
  };
  const repo = new NormalizedApplicationCredentials(prisma);
  assert.deepEqual(await repo.authenticate(issued.token), { applicationId: 'app1', orgId: 'org1', credentialId: issued.record.id });
  assert.equal(await repo.authenticate(issued.token.slice(0, -1) + (issued.token.endsWith('a') ? 'b' : 'a')), null);
});

test('normalized credentials reject inactive organization and revoked key', async () => {
  const issued = issueApplicationCredential('app1', 'org1', new Date(Date.now() + 60000));
  const repo = new NormalizedApplicationCredentials({
    $queryRaw: async () => [issued.record],
    organization: { findUnique: async () => ({ status: 'inactive' }) },
  });
  assert.equal(await repo.authenticate(issued.token), null);
  const revoked = new NormalizedApplicationCredentials({
    $queryRaw: async () => [{ ...issued.record, active: false }],
    organization: { findUnique: async () => ({ status: 'active' }) },
  });
  assert.equal(await revoked.authenticate(issued.token), null);
});

test('normalized credential revocation is scoped to organization', async () => {
  let invoked = false;
  const repo = new NormalizedApplicationCredentials({ $executeRaw: async () => { invoked = true; return 1; } });
  assert.equal(await repo.revoke('invalid', 'org1'), false);
  assert.equal(invoked, false);
  assert.equal(await repo.revoke('a'.repeat(24), 'org1'), true);
});
