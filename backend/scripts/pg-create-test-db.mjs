import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertSafeTestDatabase,
  assertSameServer,
  quotePgIdent,
} from './pg-test-utils.mjs';

const BACKEND = path.resolve('.');
// Toda a validação ocorre antes de conectar ao servidor de manutenção.
const target = assertSafeTestDatabase(process.env.DATABASE_URL, { role: 'target' });
const admin = assertSafeTestDatabase(process.env.PG_TEST_ADMIN_URL, { role: 'admin' });
assertSameServer(target, admin);

const clientPath = path.resolve(BACKEND, 'generated/postgresql/index.js');
try {
  await import(pathToFileURL(clientPath).href);
} catch {
  execFileSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'generate', '--schema', 'prisma/postgresql/schema.prisma'],
    { cwd: BACKEND, env: process.env, stdio: 'ignore' },
  );
}

const { PrismaClient } = await import(pathToFileURL(clientPath).href);
const prisma = new PrismaClient({ datasources: { db: { url: admin.raw } } });
await prisma.$connect();
try {
  const dbIdent = quotePgIdent(target.database);
  const existing = await prisma.$queryRawUnsafe(
    'SELECT 1 AS ok FROM pg_database WHERE datname = $1',
    target.database,
  );
  if (existing.length === 0) {
    if (target.username) {
      await prisma.$executeRawUnsafe(
        `CREATE DATABASE ${dbIdent} OWNER ${quotePgIdent(target.username)}`,
      );
    } else {
      await prisma.$executeRawUnsafe(`CREATE DATABASE ${dbIdent}`);
    }
    console.log(`Banco de teste criado: ${target.database}`);
  } else {
    console.log(`Banco de teste já existe: ${target.database}`);
  }
} finally {
  await prisma.$disconnect();
}
