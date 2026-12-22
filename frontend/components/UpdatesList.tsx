'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

type Update = {
  id: string;
  title: string;
  source?: string | null;
  createdAt: string;
  updatedAt?: string;
  chunkCount: number;
};

export default function UpdatesList({ isAdmin }: { isAdmin: boolean }) {
  const [items, setItems] = useState<Update[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/updates', { credentials: 'include' })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(data?.message ?? 'Falha ao carregar atualizações.');
        }
        setItems(data?.updates ?? []);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Falha ao carregar atualizações.'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="stack">
      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}

      {isAdmin ? (
        <section className="panel callout-panel">
          <div>
            <h2>Como cadastrar</h2>
            <p className="hint">
              Atualizações tributárias são documentos da base de conhecimento com o tipo
              &ldquo;Atualização tributária&rdquo;. Cadastre ou edite o texto na base de
              conhecimento e ele passa a aparecer aqui e nas respostas do chat.
            </p>
          </div>
          <Link className="btn btn-primary" href="/documentos?tipo=update">
            Cadastrar atualização
          </Link>
        </section>
      ) : null}

      <section className="panel">
        <div className="section-head">
          <div>
            <h2>Atualizações cadastradas</h2>
            <p className="hint">{items.length} atualização(ões) na base.</p>
          </div>
          <Link className="btn btn-small" href="/documentos">
            Abrir base de conhecimento
          </Link>
        </div>

        {loading ? (
          <p className="hint">Carregando...</p>
        ) : items.length === 0 ? (
          <div className="empty-state">
            <strong>Nenhuma atualização cadastrada.</strong>
            <p>
              Para cadastrar, abra a base de conhecimento, escolha o tipo &ldquo;Atualização
              tributária&rdquo;, informe o título, a fonte e o conteúdo.
            </p>
            <Link className="btn btn-primary" href="/documentos?tipo=update">
              Ir para a base de conhecimento
            </Link>
          </div>
        ) : (
          <div className="doc-grid">
            {items.map((item) => (
              <article key={item.id} className="doc-card">
                <div className="doc-card-top">
                  <span className="badge badge-info">Atualização tributária</span>
                </div>
                <h3 className="doc-title">{item.title}</h3>
                {item.source ? <p className="doc-source">Fonte: {item.source}</p> : null}
                <div className="doc-meta">
                  <span>
                    {new Date(item.updatedAt ?? item.createdAt).toLocaleDateString('pt-BR')}
                  </span>
                  <span>{item.chunkCount} trechos</span>
                </div>
                {isAdmin ? (
                  <div className="actions">
                    <Link className="btn btn-small" href={`/documentos?edit=${item.id}`}>
                      Editar
                    </Link>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
