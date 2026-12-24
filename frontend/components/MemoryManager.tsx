'use client';

import { useCallback, useEffect, useState } from 'react';

type Mem = {
  id: string;
  kind: string;
  title: string | null;
  content: string;
  category: string | null;
  importance: number;
  status: string;
  createdAt: string;
};

function errorMessage(value: unknown, fallback: string): string {
  const payload = value as { message?: string | string[] } | null;
  if (payload?.message) {
    return Array.isArray(payload.message) ? payload.message.join(' ') : payload.message;
  }
  return fallback;
}

export default function MemoryManager() {
  const [mems, setMems] = useState<Mem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/memory/user', { credentials: 'include' });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(errorMessage(data, 'Falha ao carregar memórias.'));
      setMems(Array.isArray(data) ? data : data?.memories ?? []);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar memórias.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!content.trim()) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const res = await fetch('/api/memory/user', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title || null, content, kind: 'episodic' }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(errorMessage(data, 'Falha ao criar memória.'));
      setTitle('');
      setContent('');
      setSuccess('Memória criada.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao criar memória.');
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    if (!confirm('Excluir esta memória?')) return;
    try {
      const res = await fetch(`/api/memory/user/${id}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) throw new Error('Falha ao excluir.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao excluir.');
    }
  }

  return (
    <div>
      <form onSubmit={create} className="card" style={{ marginBottom: 16 }}>
        <h3>Nova memória pessoal</h3>
        <input className="input" placeholder="Título (opcional)" value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea className="input" placeholder="Conteúdo" value={content} onChange={(e) => setContent(e.target.value)} rows={4} required />
        <button className="btn" type="submit" disabled={saving}>{saving ? 'Salvando...' : 'Criar'}</button>
        {success ? <p className="success">{success}</p> : null}
        {error ? <p className="error">{error}</p> : null}
      </form>
      {loading ? <p>Carregando...</p> : null}
      <ul className="list">
        {mems.map((m) => (
          <li key={m.id} className="card">
            <strong>{m.title || '(sem título)'}</strong> <span className="muted">{m.kind}</span>
            <p>{m.content}</p>
            <button className="btn btn-small" onClick={() => remove(m.id)}>Excluir</button>
          </li>
        ))}
      </ul>
      {!loading && mems.length === 0 ? <p className="muted">Nenhuma memória pessoal.</p> : null}
    </div>
  );
}
