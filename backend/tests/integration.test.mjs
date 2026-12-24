import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient } from '../node_modules/@prisma/client/index.js';

const dbPath = '/tmp/scratchpad/fresh.db';
const prisma = new PrismaClient({ datasources: { db: { url: `file:${dbPath}` } } });

async function makeUserMemory() {
  const user = await prisma.user.create({ data: { phone: `55${Date.now()}${Math.floor(Math.random()*1000)}`, passwordHash: 'x', role: 'USER' } });
  const um = await prisma.userMemory.create({ data: { ownerUserId: user.id, content: 'c' } });
  return { user, um };
}

test('trigger: MemoryVersion.memoryId deve igualar COALESCE', async () => {
  const { user, um } = await makeUserMemory();
  let failed = false;
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO MemoryVersion (id, memoryId, version, content, changeType, actorType, ownerUserId, userMemoryId) VALUES ('mv-${um.id}','wrong',1,'c','create','user','${user.id}','${um.id}')`,
    );
  } catch (e) {
    failed = true;
  }
  assert.equal(failed, true);
});

test('trigger: MemorySource.memoryId deve igualar COALESCE', async () => {
  const { um } = await makeUserMemory();
  let failed = false;
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO MemorySource (id, memoryId, sourceType, userMemoryId) VALUES ('ms-${um.id}','wrong','manual','${um.id}')`,
    );
  } catch (e) {
    failed = true;
  }
  assert.equal(failed, true);
});

test('trigger: AuditEvent append-only (UPDATE bloqueado)', async () => {
  const ev = await prisma.auditEvent.create({ data: { action: 'a', resourceType: 'R', resourceId: '1' } });
  let failed = false;
  try {
    await prisma.$executeRawUnsafe(`UPDATE AuditEvent SET action='b' WHERE id='${ev.id}'`);
  } catch (e) {
    failed = true;
  }
  assert.equal(failed, true);
});

test('trigger: MemoryVersion exactly_one', async () => {
  const { user, um } = await makeUserMemory();
  let failed = false;
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO MemoryVersion (id, memoryId, version, content, changeType, actorType, ownerUserId, userMemoryId, organizationMemoryId) VALUES ('mvo-${um.id}','${um.id}',1,'c','create','user','${user.id}','${um.id}','orgx')`,
    );
  } catch (e) {
    failed = true;
  }
  assert.equal(failed, true);
});

await prisma.$disconnect();
