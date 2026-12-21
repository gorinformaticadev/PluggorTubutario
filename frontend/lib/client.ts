export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const payload = data as { message?: string | string[]; code?: string } | null;
    let message = `Erro (${response.status}).`;
    if (payload?.message) {
      message = Array.isArray(payload.message) ? payload.message.join(' ') : payload.message;
    }
    throw new Error(message);
  }

  return data as T;
}
