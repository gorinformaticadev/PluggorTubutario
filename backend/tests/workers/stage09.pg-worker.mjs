import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const BACKEND = path.resolve('.');
process.chdir(BACKEND);

const PG_URL = process.env.DATABASE_URL;
const REQUEST_ID = process.env.REQUEST_ID;
const ACTOR_ID = process.env.ACTOR_ID;

if (!PG_URL || !REQUEST_ID || !ACTOR_ID) {
  console.error(JSON.stringify({ ok: false, error: 'missing env' }));
  process.exit(1);
}

async function main() {
  try {
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'generate', '--schema', 'prisma/postgresql/schema.prisma'], { cwd: BACKEND, env: process.env, stdio: 'ignore' });
  } catch {}

  const { PrismaClient } = await import(pathToFileURL(path.resolve(BACKEND, 'generated/postgresql/index.js')).href);
  const { DeletionService } = await import(pathToFileURL(path.resolve(BACKEND, 'dist/deletion/deletion.service.js')).href);
  const { OrganizationsService } = await import(pathToFileURL(path.resolve(BACKEND, 'dist/organizations/organizations.service.js')).href);
  const { AuditService } = await import(pathToFileURL(path.resolve(BACKEND, 'dist/audit/audit.service.js')).href);

  process.env.DELETION_HMAC_KEY = process.env.DELETION_HMAC_KEY || 'a'.repeat(40);
  process.env.DELETION_ENCRYPTION_KEY = process.env.DELETION_ENCRYPTION_KEY || 'b'.repeat(40);
  process.env.DELETION_ACTIVE_KEY_VERSION = process.env.DELETION_ACTIVE_KEY_VERSION || 'hmac-sha256-v1';
  process.env.DELETION_ACTIVE_ENCRYPTION_KEY_VERSION = process.env.DELETION_ACTIVE_ENCRYPTION_KEY_VERSION || 'aes-256-gcm-v1';
  process.env.NODE_ENV = 'test';

  const prisma = new PrismaClient({ datasources: { db: { url: PG_URL } } });
  await prisma.$connect();
  const audit = new AuditService(prisma);
  const orgs = new OrganizationsService(prisma, audit);
  const svc = new DeletionService(prisma, orgs, audit);

  try {
    const result = await svc.processRequest(ACTOR_ID, REQUEST_ID);
    console.log(JSON.stringify({ ok: true, status: result.status, attempts: result.attempts }));
    await prisma.$disconnect();
    process.exit(0);
  } catch (e) {
    console.log(JSON.stringify({ ok: false, status: e?.getStatus?.() ?? null, message: String(e?.message ?? e) }));
    await prisma.$disconnect().catch(() => {});
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(JSON.stringify({ ok: false, error: String(e?.message ?? e) }));
  process.exit(1);
});
