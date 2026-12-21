'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch } from '@/lib/client';

export default function LogoutButton() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function onClick() {
    setLoading(true);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Mesmo com falha na API, volta para o login.
    }
    router.replace('/login');
    router.refresh();
  }

  return (
    <button className="btn btn-ghost" type="button" onClick={onClick} disabled={loading}>
      {loading ? 'Saindo...' : 'Sair'}
    </button>
  );
}
