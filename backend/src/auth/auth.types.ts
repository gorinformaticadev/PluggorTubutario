import type { User } from '@prisma/client';

export const SESSION_COOKIE = 'tributai_session';

export interface AuthUser {
  id: string;
  phone: string;
  role: string;
  active: boolean;
  mustChangePassword: boolean;
  lockedUntil: Date | null;
  termsAcceptedVersion: string | null;
  termsAcceptedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicUser {
  id: string;
  phone: string;
  role: string;
  active: boolean;
  mustChangePassword: boolean;
  lockedUntil: string | null;
  termsAcceptedVersion: string | null;
  termsAcceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RequestLike {
  headers: Record<string, string | string[] | undefined>;
  secure?: boolean;
  ip?: string;
  socket?: { remoteAddress?: string };
  user?: AuthUser;
  sessionId?: string;
}

export interface ResponseLike {
  setHeader(name: string, value: string): void;
}

export function toPublicUser(
  user: Pick<
    User,
    | 'id'
    | 'phone'
    | 'role'
    | 'active'
    | 'mustChangePassword'
    | 'lockedUntil'
    | 'termsAcceptedVersion'
    | 'termsAcceptedAt'
    | 'createdAt'
    | 'updatedAt'
  >,
): PublicUser {
  return {
    id: user.id,
    phone: user.phone,
    role: user.role,
    active: user.active,
    mustChangePassword: user.mustChangePassword,
    lockedUntil: user.lockedUntil ? user.lockedUntil.toISOString() : null,
    termsAcceptedVersion: user.termsAcceptedVersion ?? null,
    termsAcceptedAt: user.termsAcceptedAt ? user.termsAcceptedAt.toISOString() : null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export function headerString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? '';
  }
  return value ?? '';
}

export function isSecureRequest(req: RequestLike): boolean {
  if (req.secure) {
    return true;
  }
  return headerString(req.headers['x-forwarded-proto']).split(',')[0].trim() === 'https';
}

export function clientIp(req: RequestLike): string {
  const forwarded = headerString(req.headers['x-forwarded-for']).split(',')[0].trim();
  if (forwarded) {
    return forwarded;
  }
  return req.ip ?? req.socket?.remoteAddress ?? 'desconhecido';
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) {
    return null;
  }
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) {
      continue;
    }
    if (part.slice(0, index).trim() === name) {
      const raw = part.slice(index + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function buildSessionCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearSessionCookie(secure: boolean): string {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}
