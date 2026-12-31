import { Injectable } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
const scopeQueues = new Map<string, Promise<void>>();

function readLimit(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  if (!/^\d+$/.test(raw.trim())) throw new Error(`${name} must be a positive integer`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}

export class UsageLimitExceeded extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super('Application usage limit exceeded');
    this.name = 'UsageLimitExceeded';
  }
}

export interface UsageLimits {
  perMinute: number;
  perDay: number;
}

@Injectable()
export class DistributedUsageLimiter {
  private readonly perMinute = readLimit('PLUGORAI_RATE_LIMIT_PER_MINUTE', 30);
  private readonly perDay = readLimit('PLUGORAI_DAILY_REQUEST_LIMIT', 1000);
  private lastCleanupAt = 0;
  private cleanupInFlight: Promise<void> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async consume(scopeId: string, now = new Date(), limits?: UsageLimits): Promise<void> {
    if (!scopeId.trim() || scopeId.length > 200 || !Number.isFinite(now.getTime())) {
      throw new Error('Invalid usage quota scope');
    }
    const perMinute = limits?.perMinute ?? this.perMinute;
    const perDay = limits?.perDay ?? this.perDay;
    if (![perMinute, perDay].every((limit) => Number.isSafeInteger(limit) && limit > 0)) {
      throw new Error('Usage quota limits must be positive integers');
    }
    const queueKey = `${process.env.DATABASE_URL ?? ''}\u0000${scopeId}`;
    const previous = scopeQueues.get(queueKey) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    scopeQueues.set(queueKey, current);
    await previous;
    try {
      await this.consumeSerialized(scopeId, now, { perMinute, perDay });
    } finally {
      release();
      if (scopeQueues.get(queueKey) === current) scopeQueues.delete(queueKey);
    }
  }

  private async consumeSerialized(scopeId: string, now: Date, limits: UsageLimits): Promise<void> {
    await this.cleanup(now);
    const minuteStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const windows = [
      { type: 'minute', start: minuteStart, limit: limits.perMinute, retryAfter: Math.ceil((minuteStart.getTime() + MINUTE_MS - now.getTime()) / 1000) },
      { type: 'day', start: dayStart, limit: limits.perDay, retryAfter: Math.ceil((dayStart.getTime() + DAY_MS - now.getTime()) / 1000) },
    ] as const;

    const counts = await this.prisma.$transaction(async (tx) => Promise.all(windows.map(async (window) => {
      const counter = await tx.plugorUsageCounter.upsert({
        where: {
          scopeId_windowType_windowStart: {
            scopeId,
            windowType: window.type,
            windowStart: window.start,
          },
        },
        create: {
          scopeId,
          windowType: window.type,
          windowStart: window.start,
          requestCount: 1,
        },
        update: { requestCount: { increment: 1 } },
        select: { requestCount: true },
      });
      return { count: counter.requestCount, limit: window.limit, retryAfter: window.retryAfter };
    })));

    const exceeded = counts.filter((counter) => counter.count > counter.limit);
    if (exceeded.length) {
      throw new UsageLimitExceeded(Math.max(1, Math.max(...exceeded.map((counter) => counter.retryAfter))));
    }
  }

  private async cleanup(now: Date): Promise<void> {
    if (now.getTime() - this.lastCleanupAt < 60 * MINUTE_MS) return;
    if (!this.cleanupInFlight) {
      const cutoff = new Date(now.getTime() - 2 * DAY_MS);
      this.cleanupInFlight = this.prisma.plugorUsageCounter.deleteMany({ where: { windowStart: { lt: cutoff } } })
        .then(() => { this.lastCleanupAt = now.getTime(); })
        .finally(() => { this.cleanupInFlight = null; });
    }
    await this.cleanupInFlight;
  }
}
