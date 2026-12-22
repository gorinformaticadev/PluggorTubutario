import { createHash, randomBytes } from 'crypto';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import type { User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  generateTemporaryPassword,
  hashPassword,
  isValidPhone,
  normalizePhone,
  passwordPolicyError,
  verifyPassword,
} from './password.util';

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const SESSION_TTL_MS = envNumber('SESSION_TTL_HOURS', 8) * 60 * 60 * 1000;
const SESSION_IDLE_MS = envNumber('SESSION_IDLE_MINUTES', 60) * 60 * 1000;
const LOGIN_RATE_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_RATE_MAX = 20;

// Hash fictício usado quando o telefone não existe, para manter o tempo de resposta semelhante.
const DUMMY_HASH = bcrypt.hashSync('tributai-dummy-password-for-timing', 12);

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export interface LoginContext {
  ip: string;
  userAgent: string;
}

export interface LoginResult {
  token: string;
  user: User;
  maxAgeSeconds: number;
}

export interface ValidatedSession {
  sessionId: string;
  user: User;
}

@Injectable()
export class AuthService {
  private readonly loginAttempts = new Map<string, number[]>();

  constructor(private readonly prisma: PrismaService) {}

  async login(phoneInput: string, password: string, context: LoginContext): Promise<LoginResult> {
    this.checkLoginRate(context.ip);

    const phone = normalizePhone(phoneInput);
    if (!isValidPhone(phone)) {
      await verifyPassword(password, DUMMY_HASH);
      throw new UnauthorizedException('Telefone ou senha inválidos.');
    }

    const now = new Date();
    const user = await this.prisma.user.findUnique({ where: { phone } });

    if (user?.lockedUntil && user.lockedUntil.getTime() > now.getTime()) {
      const remainingMs = user.lockedUntil.getTime() - now.getTime();
      const minutes = Math.max(1, Math.ceil(remainingMs / 60000));
      throw new HttpException(
        `Conta bloqueada temporariamente. Tente novamente em ${minutes} minuto(s).`,
        HttpStatus.LOCKED,
      );
    }

    const valid = user
      ? await verifyPassword(password, user.passwordHash)
      : await verifyPassword(password, DUMMY_HASH).then(() => false);

    if (!user || !valid) {
      if (user) {
        const expiredLock = Boolean(user.lockedUntil && user.lockedUntil.getTime() <= now.getTime());
        const attempts = expiredLock ? 1 : user.failedLoginAttempts + 1;
        if (attempts >= MAX_FAILED_ATTEMPTS) {
          const lockedUntil = new Date(now.getTime() + LOCK_MINUTES * 60000);
          await this.prisma.user.update({
            where: { id: user.id },
            data: { failedLoginAttempts: attempts, lockedUntil },
          });
          throw new HttpException(
            `Conta bloqueada temporariamente por ${LOCK_MINUTES} minutos devido a tentativas inválidas.`,
            HttpStatus.LOCKED,
          );
        }
        await this.prisma.user.update({
          where: { id: user.id },
          data: { failedLoginAttempts: attempts, lockedUntil: null },
        });
      }
      throw new UnauthorizedException('Telefone ou senha inválidos.');
    }

    if (!user.active) {
      throw new UnauthorizedException('Usuário desativado. Procure o administrador.');
    }

    if (user.failedLoginAttempts !== 0 || user.lockedUntil !== null) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: 0, lockedUntil: null },
      });
    }

    await this.prisma.session.deleteMany({ where: { expiresAt: { lt: now } } });

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    await this.prisma.session.create({
      data: {
        tokenHash: sha256(token),
        userId: user.id,
        expiresAt,
        lastSeenAt: now,
        ip: context.ip.slice(0, 64),
        userAgent: context.userAgent.slice(0, 255),
      },
    });

    return {
      token,
      user,
      maxAgeSeconds: Math.floor(SESSION_TTL_MS / 1000),
    };
  }

  async validateSession(token: string): Promise<ValidatedSession | null> {
    if (!token || token.length < 20) {
      return null;
    }
    const now = new Date();
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: true },
    });
    if (!session) {
      return null;
    }

    const expired = session.expiresAt.getTime() <= now.getTime();
    const idle = session.lastSeenAt.getTime() + SESSION_IDLE_MS <= now.getTime();
    if (session.revokedAt !== null || expired || idle || !session.user.active) {
      if (session.revokedAt === null) {
        await this.prisma.session.update({
          where: { id: session.id },
          data: { revokedAt: now },
        });
      }
      return null;
    }

    if (now.getTime() - session.lastSeenAt.getTime() > 60000) {
      await this.prisma.session.update({
        where: { id: session.id },
        data: { lastSeenAt: now },
      });
    }

    return { sessionId: session.id, user: session.user };
  }

  async logout(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async changePassword(
    userId: string,
    currentSessionId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const now = new Date();
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.active) {
      throw new UnauthorizedException('Sessão inválida.');
    }
    if (user.lockedUntil && user.lockedUntil.getTime() > now.getTime()) {
      const minutes = Math.max(1, Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60000));
      throw new HttpException(
        `Conta bloqueada temporariamente. Tente novamente em ${minutes} minuto(s).`,
        HttpStatus.LOCKED,
      );
    }

    const currentOk = await verifyPassword(currentPassword, user.passwordHash);
    if (!currentOk) {
      const expiredLock = Boolean(user.lockedUntil && user.lockedUntil.getTime() <= now.getTime());
      const attempts = expiredLock ? 1 : user.failedLoginAttempts + 1;
      const lockedUntil =
        attempts >= MAX_FAILED_ATTEMPTS ? new Date(now.getTime() + LOCK_MINUTES * 60000) : null;
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: attempts, lockedUntil },
      });
      if (lockedUntil) {
        throw new HttpException(
          `Conta bloqueada temporariamente por ${LOCK_MINUTES} minutos devido a tentativas inválidas.`,
          HttpStatus.LOCKED,
        );
      }
      throw new BadRequestException('Senha atual incorreta.');
    }

    if (currentPassword === newPassword) {
      throw new BadRequestException('A nova senha deve ser diferente da senha atual.');
    }
    const policyError = passwordPolicyError(newPassword, user.phone);
    if (policyError) {
      throw new BadRequestException(policyError);
    }

    const passwordHash = await hashPassword(newPassword);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          mustChangePassword: false,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      }),
      this.prisma.session.updateMany({
        where: { userId: user.id, revokedAt: null, NOT: { id: currentSessionId } },
        data: { revokedAt: now },
      }),
    ]);
  }

  async acceptTerms(userId: string, version: string, context: LoginContext): Promise<User> {
    const now = new Date();
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.active) {
      throw new UnauthorizedException('Sessão inválida.');
    }
    const [updated] = await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { termsAcceptedVersion: version, termsAcceptedAt: now },
      }),
      this.prisma.termAcceptance.create({
        data: {
          userId,
          version,
          acceptedAt: now,
          ip: context.ip.slice(0, 64),
          userAgent: context.userAgent.slice(0, 255),
        },
      }),
    ]);
    return updated;
  }

  async revokeUserSessions(userId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  generateTemporaryPassword(): string {
    return generateTemporaryPassword();
  }

  private checkLoginRate(ip: string): void {
    const now = Date.now();
    const key = ip || 'desconhecido';
    const windowStart = now - LOGIN_RATE_WINDOW_MS;
    const attempts = (this.loginAttempts.get(key) ?? []).filter((t) => t > windowStart);
    if (attempts.length >= LOGIN_RATE_MAX) {
      this.loginAttempts.set(key, attempts);
      throw new HttpException(
        'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    attempts.push(now);
    this.loginAttempts.set(key, attempts);
    if (this.loginAttempts.size > 5000) {
      for (const [entryKey, stamps] of this.loginAttempts) {
        if (stamps.every((t) => t <= windowStart)) {
          this.loginAttempts.delete(entryKey);
        }
      }
    }
  }
}
