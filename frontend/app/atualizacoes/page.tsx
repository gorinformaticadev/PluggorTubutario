'use client';
import { useEffect, useState } from 'react';

type Update = { id: string; title: string; source?: string; createdAt: string; chunkCount: number };

export default function UpdatesPage() {
  const [items, setItems] = useState<Update[]>([]);
  useEffect(() => {
    fetch('/api/updates', { credentials: 'include' })
      .then((r) => r.json())
      .then((d) => setItems(d.updates ?? []))
      .catch(() => {});
  }, []);

  return (
    <main style={{ maxWidth: 900, margin: '2rem auto', padding: '0 1rem' }}>
      <h1>Atualizações tributárias</h1>
      {items.length === 0 && <p>Nenhuma atualização cadastrada. Adicione documentos do tipo "update" na base de conhecimento.</p>}
      <ul>
        {items.map((u) => (
          <li key={u.id} style={{ marginBottom: 12, borderBottom: '1px solid #eee', paddingBottom: 8 }}>
            <strong>{u.title}</strong>
            {u.source && <span> — {u.source}</span>}
            <div style={{ fontSize: 12, color: '#666' }}>{new Date(u.createdAt).toLocaleString()} · {u.chunkCount} chunks</div>
          </li>
        ))}
      </ul>
    </main>
  );
}
