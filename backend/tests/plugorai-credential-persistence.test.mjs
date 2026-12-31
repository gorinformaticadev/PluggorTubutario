import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaApplicationCredentials } from '../dist/agents/prisma-application-credentials.js';

function prismaMock() {
  const records = new Map();
  return {
    records,
    setting: {
      create: async ({ data }) => { records.set(data.key, data.value); },
      findUnique: async ({ where }) => records.has(where.key) ? { value: records.get(where.key) } : null,
      update: async ({ where, data }) => { records.set(where.key, data.value); },
    },
    organization: { findUnique: async ({ where }) => ({ status: where.id === 'org1' ? 'active' : 'inactive' }) },
  };
}

test('persists only hashed credentials and authenticates active organization', async () => {
  const prisma = prismaMock();
  const store = new PrismaApplicationCredentials(prisma);
  const { token, id } = await store.issue('app1', 'org1', new Date(Date.now() + 86400000));
  assert.ok(!JSON.stringify([...prisma.records]).includes(token));
  assert.deepEqual(await store.authenticate(token), { applicationId: 'app1', orgId: 'org1', credentialId: id });
  assert.equal(await store.revoke(id), true);
  assert.equal(await store.authenticate(token), null);
});

test('rejects credentials for inactive organizations', async () => {
  const store = new PrismaApplicationCredentials(prismaMock());
  const { token } = await store.issue('app2', 'inactive', new Date(Date.now() + 86400000));
  assert.equal(await store.authenticate(token), null);
});
