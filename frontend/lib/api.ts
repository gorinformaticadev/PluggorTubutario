import { cookies } from 'next/headers';

export interface AuthUser {
  id: string;
  phone: string;
  role: 'SUPER_ADMIN' | 'USER' | string;
  active: boolean;
  mustChangePassword: boolean;
  lockedUntil: string | null;
  termsAcceptedVersion: string | null;
  termsAcceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HealthResponse {
  status: string;
  version: string;
  database: string;
  ollama?: {
    reachable: boolean;
    activeModel: string;
    modelAvailable: boolean;
  };
}

const backendUrl = process.env.BACKEND_URL ?? 'http://127.0.0.1:3001';

export async function getMe(): Promise<AuthUser | null> {
  const cookieStore = cookies();
  const session = cookieStore.get('tributai_session');
  if (!session) {
    return null;
  }
  try {
    const response = await fetch(`${backendUrl}/api/auth/me`, {
      headers: { cookie: `tributai_session=${session.value}` },
      cache: 'no-store',
    });
    if (!response.ok) {
      return null;
    }
    const data = (await response.json()) as { user?: AuthUser | null };
    return data.user ?? null;
  } catch {
    return null;
  }
}

export async function getHealth(): Promise<HealthResponse | null> {
  try {
    const response = await fetch(`${backendUrl}/api/health`, { cache: 'no-store' });
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as HealthResponse;
  } catch {
    return null;
  }
}
