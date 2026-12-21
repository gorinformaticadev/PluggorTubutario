'use client';
import { useEffect, useState } from 'react';

type Doc = { id: string; title: string; source?: string; status: string; chunkCount: number; createdAt: string };

export default function DocumentsPage() {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [source, setSource] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function load() {
    const res = await fetch('/api/documents', { credentials: 'include' });
    const data = await res.json();
    if (res.ok) setDocs(data.documents ?? []);
  }

  useEffect(() => { load(); }, []);

  async function create() {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ title, content, source: source || undefined }),
      });
      const data = await res.json();
      if (!res.ok) setError(data?.message ?? 'Erro.');
      else {
        setTitle(''); setContent(''); setSource('');
        await load();
      }
    } catch {
      setError('Erro de comunicação.');
    } finally {
      setLoading(false);
    }
  }

  async function remove(id: string) {
    await fetch(`/api/documents/${id}`, { method: 'DELETE', credentials: 'include' });
    await load();
  }

  return (
    <main style={{ maxWidth: 900, margin: '2rem auto', padding: '0 1rem' }}>
      <h1>Base de conhecimento</h1>
      <section style={{ marginBottom: 24, border: '1px solid #ccc', padding: 12, borderRadius: 8 }}>
        <h2>Novo documento</h2>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Título" style={{ width: '100%', marginBottom: 8, padding: 6 }} />
        <input value={source} onChange={(e) => setSource(e.target.value)} placeholder="Fonte (opcional)" style={{ width: '100%', marginBottom: 8, padding: 6 }} />
        <textarea value={content} onChange={(e) => setContent(e.target.value)} placeholder="Conteúdo do documento" rows={8} style={{ width: '100%', marginBottom: 8, padding: 6 }} />
        <button onClick={create} disabled={loading || !title || !content}>Adicionar</button>
        {error && <p style={{ color: 'red' }}>{error}</p>}
      </section>
      <section>
        <h2>Documentos</h2>
        {docs.length === 0 && <p>Nenhum documento.</p>}
        <ul>
          {docs.map((d) => (
            <li key={d.id} style={{ marginBottom: 8 }}>
              <strong>{d.title}</strong> — {d.status} — {d.chunkCount} chunks
              {d.source && <span> — {d.source}</span>}
              <button onClick={() => remove(d.id)} style={{ marginLeft: 8 }}>Excluir</button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
