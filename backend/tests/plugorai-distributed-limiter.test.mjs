import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DistributedUsageLimiter, UsageLimitExceeded } from '../dist/agents/distributed-usage-limiter.js';
import { PrismaClient } from '@prisma/client';

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('per-application limits are shared across concurrent requests and fixed windows', async (t) => {
  const databaseName = `.plugorai-limiter-${process.pid}-${randomUUID()}.db`;
  const databasePath = path.join(backend, 'prisma', databaseName);
  const previousUrl = process.env.DATABASE_URL;
  const previousMinuteLimit = process.env.PLUGORAI_RATE_LIMIT_PER_MINUTE;
  const previousDailyLimit = process.env.PLUGORAI_DAILY_REQUEST_LIMIT;
  process.env.DATABASE_URL = `file:./${databaseName}`;
  process.env.PLUGORAI_RATE_LIMIT_PER_MINUTE = '3';
  process.env.PLUGORAI_DAILY_REQUEST_LIMIT = '4';

  const setup = new DatabaseSync(databasePath);
  setup.exec(readFileSync(path.join(backend, 'prisma/migrations/20261231100000_plugorai_usage_counters/migration.sql'), 'utf8'));
  setup.close();

  const prisma = new PrismaClient();
  t.after(async () => {
    await prisma.$disconnect();
    rmSync(databasePath, { force: true });
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
    if (previousMinuteLimit === undefined) delete process.env.PLUGORAI_RATE_LIMIT_PER_MINUTE;
    else process.env.PLUGORAI_RATE_LIMIT_PER_MINUTE = previousMinuteLimit;
    if (previousDailyLimit === undefined) delete process.env.PLUGORAI_DAILY_REQUEST_LIMIT;
    else process.env.PLUGORAI_DAILY_REQUEST_LIMIT = previousDailyLimit;
  });

  await prisma.$connect();
  const limiter = new DistributedUsageLimiter(prisma);
  const start = new Date('2026-12-31T12:00:00.000Z');
  const results = await Promise.allSettled(
    Array.from({ length: 6 }, () => new DistributedUsageLimiter(prisma).consume('org-1:app-1', start)),
  );
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 3);
  const rejected = results.filter((result) => result.status === 'rejected');
  assert.equal(rejected.length, 3);
  assert.ok(rejected.every((result) => result.reason instanceof UsageLimitExceeded));
  assert.ok(rejected.some((result) => result.reason.retryAfterSeconds > 60));

  const nextWindow = new Date('2027-01-01T00:00:00.000Z');
  await limiter.consume('org-1:app-1', nextWindow);
  await limiter.consume('org-1:app-2', start);
  const counters = await prisma.plugorUsageCounter.findMany({ orderBy: [{ scopeId: 'asc' }, { windowType: 'asc' }] });
  assert.equal(counters.find((counter) => counter.scopeId === 'org-1:app-1' && counter.windowType === 'minute' && counter.windowStart.getTime() === start.getTime()).requestCount, 6);
  assert.equal(counters.find((counter) => counter.scopeId === 'org-1:app-1' && counter.windowType === 'day' && counter.windowStart.getTime() === Date.UTC(2026, 11, 31)).requestCount, 6);
  assert.equal(counters.find((counter) => counter.scopeId === 'org-1:app-1' && counter.windowType === 'day' && counter.windowStart.getTime() === nextWindow.getTime()).requestCount, 1);

  const policyResults = await Promise.allSettled(
    Array.from({ length: 3 }, () => limiter.consume('org-1:app-policy', start, { perMinute: 2, perDay: 2 })),
  );
  assert.equal(policyResults.filter((result) => result.status === 'fulfilled').length, 2);
  assert.ok(policyResults.find((result) => result.status === 'rejected').reason instanceof UsageLimitExceeded);
  await assert.rejects(
    limiter.consume('org-1:app-policy', new Date(start.getTime() + 60_000), { perMinute: 10, perDay: 2 }),
    UsageLimitExceeded,
  );
});
