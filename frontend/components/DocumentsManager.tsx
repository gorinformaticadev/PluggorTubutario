'use client';

import { useCallback, useEffect, useState } from 'react';

type Doc = {
  id: string;
  title: string;
  source: string | null;
  type: string;
  status: string;
  chunkCount: number;
  fetchedPages?: number;
  lastSyncedAt?: string | null;
  syncError?: string | null;
  createdAt: string;
  updatedAt?: string;
};

type Filter = 'all' | 'knowledge' | 'update';

function errorMessage(value: unknown, fallback: string): string {
  const payload = value as { message?: string | string[] } | null;
  if (payload?.message) {
    return Array.isArray(payload.message) ? payload.message.join(' ') : payload.message;
  }
  return fallback;
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value.trim());
}

export default function DocumentsManager({ isAdmin }: { isAdmin: boolean }) {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [title, setTitle] = useState('');
  const [source, setSource] = useState('');
  const [content, setContent] = useState('');
  const [type, setType] = useState('knowledge');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [syncingAll, setSyncingAll] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/documents', { credentials: 'include' });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(errorMessage(data, 'Falha ao carregar documentos.'));
      }
      setDocs(data?.documents ?? []);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar documentos.');
    } finally {
      setLoading(false);
    }
  }, []);

  const startEdit = useCallback(
    async (id: string) => {
      if (!isAdmin) {
        return;
      }
      setLoadingDoc(true);
      setError('');
      setSuccess('');
      try {
        const res = await fetch(`/api/documents/${id}`, { credentials: 'include' });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.document) {
          throw new Error(errorMessage(data, 'Documento não encontrado.'));
        }
        const doc = data.document as {
          id: string;
          title: string;
          source: string | null;
          notes?: string | null;
          content: string;
          type: string;
          fetchedPages?: number;
        };
        setEditingId(doc.id);
        setTitle(doc.title ?? '');
        setSource(doc.source ?? '');
        setContent(doc.notes ?? (doc.fetchedPages && doc.fetchedPages > 0 ? '' : doc.content ?? ''));
        setType(doc.type === 'update' ? 'update' : 'knowledge');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Documento não encontrado.');
      } finally {
        setLoadingDoc(false);
      }
    },
    [isAdmin],
  );

  useEffect(() => {
    void load();
    const params = new URLSearchParams(window.location.search);
    if (params.get('tipo') === 'update') {
      setType('update');
    }
    const editId = params.get('edit');
    if (editId && isAdmin) {
      void startEdit(editId);
    }
  }, [load, startEdit, isAdmin]);

  function resetForm() {
    setEditingId(null);
    setTitle('');
    setSource('');
    setContent('');
  }

  const hasLink = isHttpUrl(source) || isHttpUrl(content);
  const canSave = Boolean(title.trim() && (content.trim() || hasLink));

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || (!content.trim() && !hasLink)) {
      setError('Informe o título e o conteúdo ou um link http(s) na fonte.');
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const res = await fetch(editingId ? `/api/documents/${editingId}` : '/api/documents', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          title: title.trim(),
          source: source.trim(),
          content,
          type,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(errorMessage(data, 'Falha ao salvar documento.'));
      }
      const pages = Number(data?.fetchedPages ?? 0);
      const linkNote = pages > 0 ? ` ${pages} página(s) do link lida(s) e guardada(s) na base.` : '';
      setSuccess(
        editingId
          ? `Documento atualizado com sucesso.${linkNote}`
          : `Documento adicionado com sucesso.${linkNote}`,
      );
      setEditingId(null);
      setTitle('');
      setSource('');
      setContent('');
      setType('knowledge');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao salvar documento.');
    } finally {
      setSaving(false);
    }
  }

  async function syncOne(doc: Doc) {
    setBusyId(doc.id);
    setError('');
    setSuccess('');
    try {
      const res = await fetch(`/api/documents/${doc.id}/sync`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(errorMessage(data, 'Falha ao sincronizar o link.'));
      }
      setSuccess(
        `Link de "${doc.title}" sincronizado: ${Number(data?.fetchedPages ?? 0)} página(s) lida(s), ${Number(data?.chunkCount ?? 0)} trecho(s) na base.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao sincronizar o link.');
      await load();
    } finally {
      setBusyId('');
    }
  }

  async function syncAll() {
    if (!window.confirm('Ler novamente todos os links cadastrados e atualizar a base de conhecimento?')) {
      return;
    }
    setSyncingAll(true);
    setError('');
    setSuccess('');
    try {
      const res = await fetch('/api/documents/sync-links', {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(errorMessage(data, 'Falha ao sincronizar links.'));
      }
      const failed = Number(data?.failed ?? 0);
      const detail =
        Array.isArray(data?.results) && failed > 0
          ? ` Falhas: ${data.results
              .filter((r: { ok: boolean }) => !r.ok)
              .map((r: { title: string; error?: string }) => `${r.title} (${r.error ?? 'erro'})`)
              .join('; ')}`
          : '';
      setSuccess(`${Number(data?.synced ?? 0)} link(s) sincronizado(s).${detail}`);
      if (failed > 0) {
        setError(`${failed} link(s) não puderam ser lidos.${detail}`);
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao sincronizar links.');
    } finally {
      setSyncingAll(false);
    }
  }

  async function remove(doc: Doc) {
    if (!window.confirm(`Excluir o documento "${doc.title}"?`)) {
      return;
    }
    setBusyId(doc.id);
    setError('');
    setSuccess('');
    try {
      const res = await fetch(`/api/documents/${doc.id}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(errorMessage(data, 'Falha ao excluir documento.'));
      }
      if (editingId === doc.id) {
        resetForm();
      }
      setSuccess('Documento excluído.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao excluir documento.');
    } finally {
      setBusyId('');
    }
  }

  const filtered = filter === 'all' ? docs : docs.filter((d) => d.type === filter);
  const linkDocs = docs.filter((d) => d.source && isHttpUrl(d.source));

  return (
    <div className="stack">
      {!isAdmin ? (
        <div className="alert alert-warn">
          Somente administradores podem cadastrar ou editar documentos.
        </div>
      ) : null}
      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}
      {success ? (
        <div className="alert alert-ok" role="status">
          {success}
        </div>
      ) : null}

      {isAdmin ? (
        <section className="panel">
          <div className="section-head">
            <div>
              <h2>{editingId ? 'Editar documento' : 'Novo documento'}</h2>
              <p className="hint">
                Se a fonte for um link (http/https), o sistema lê a página e os artigos relacionados
                do mesmo site e guarda o texto na base de conhecimento para o chat usar. Nesse caso, o
                campo Conteúdo é opcional e serve como anotação.
              </p>
            </div>
            {editingId ? <span className="badge badge-info">Editando</span> : null}
          </div>

          <form className="form" onSubmit={save} noValidate>
            <div className="form-grid-2">
              <label className="field">
                <span>Título</span>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex.: Instrução Normativa RFB 2.200/2024"
                  maxLength={200}
                  required
                />
              </label>
              <label className="field">
                <span>Tipo</span>
                <select value={type} onChange={(e) => setType(e.target.value)}>
                  <option value="knowledge">Conhecimento</option>
                  <option value="update">Atualização tributária</option>
                </select>
              </label>
            </div>
            <label className="field">
              <span>Fonte (link ou referência)</span>
              <input
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder="Ex.: https://bdc.gdoor.com.br/categorias/manuais/"
                maxLength={500}
              />
            </label>
            <label className="field">
              <span>Conteúdo {hasLink ? '(opcional — anotações)' : ''}</span>
              <textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={
                  hasLink
                    ? 'Opcional: escreva uma orientação ou cole um trecho. O conteúdo do link será lido automaticamente.'
                    : 'Cole ou escreva o conteúdo do documento...'
                }
                rows={hasLink ? 4 : 9}
              />
            </label>
            <div className="form-actions">
              <button
                className="btn btn-primary"
                type="submit"
                disabled={saving || loadingDoc || !canSave}
              >
                {loadingDoc
                  ? 'Carregando...'
                  : saving
                    ? hasLink
                      ? 'Lendo link e salvando...'
                      : 'Salvando...'
                    : editingId
                      ? 'Salvar alterações'
                      : 'Adicionar documento'}
              </button>
              {editingId ? (
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={resetForm}
                  disabled={saving}
                >
                  Cancelar edição
                </button>
              ) : null}
            </div>
          </form>
        </section>
      ) : null}

      <section className="panel">
        <div className="section-head">
          <div>
            <h2>Documentos cadastrados</h2>
            <p className="hint">
              {docs.length} documento(s) na base. {filtered.length} exibido(s).
            </p>
          </div>
          <div className="filter-row">
            {(
              [
                ['all', 'Todos'],
                ['knowledge', 'Conhecimento'],
                ['update', 'Atualizações'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`chip${filter === value ? ' active' : ''}`}
                onClick={() => setFilter(value)}
              >
                {label}
              </button>
            ))}
            {isAdmin && linkDocs.length > 0 ? (
              <button
                type="button"
                className="btn btn-small"
                onClick={() => void syncAll()}
                disabled={syncingAll || Boolean(busyId)}
              >
                {syncingAll ? 'Sincronizando links...' : 'Sincronizar todos os links'}
              </button>
            ) : null}
          </div>
        </div>

        {loading ? (
          <p className="hint">Carregando...</p>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <strong>Nenhum documento encontrado.</strong>
            <p>
              {filter === 'update'
                ? 'Cadastre um documento do tipo "Atualização tributária" para exibir atualizações aqui.'
                : 'Adicione um documento usando o formulário acima.'}
            </p>
          </div>
        ) : (
          <div className="doc-grid">
            {filtered.map((doc) => (
              <article key={doc.id} className="doc-card">
                <div className="doc-card-top">
                  <span className={`badge ${doc.type === 'update' ? 'badge-info' : 'badge-off'}`}>
                    {doc.type === 'update' ? 'Atualização tributária' : 'Conhecimento'}
                  </span>
                  <span className={`badge ${doc.status === 'ready' ? 'badge-ok' : 'badge-warn'}`}>
                    {doc.status === 'ready' ? 'Pronto' : doc.status}
                  </span>
                </div>
                <h3 className="doc-title">{doc.title}</h3>
                {doc.source ? (
                  <p className="doc-source">
                    Fonte:{' '}
                    {isHttpUrl(doc.source) ? (
                      <a href={doc.source} target="_blank" rel="noopener noreferrer">
                        {doc.source}
                      </a>
                    ) : (
                      doc.source
                    )}
                  </p>
                ) : null}
                <div className="doc-meta">
                  <span>{doc.chunkCount} trechos</span>
                  {doc.fetchedPages && doc.fetchedPages > 0 ? (
                    <span>{doc.fetchedPages} página(s) lida(s)</span>
                  ) : null}
                  <span>{new Date(doc.createdAt).toLocaleDateString('pt-BR')}</span>
                </div>
                {doc.lastSyncedAt ? (
                  <p className="hint">
                    Link lido em {new Date(doc.lastSyncedAt).toLocaleString('pt-BR')}
                  </p>
                ) : null}
                {doc.syncError ? (
                  <p className="doc-sync-error" role="alert">
                    Última leitura falhou: {doc.syncError}
                  </p>
                ) : null}
                {isAdmin ? (
                  <div className="actions">
                    <button
                      className="btn btn-small"
                      type="button"
                      onClick={() => void startEdit(doc.id)}
                      disabled={loadingDoc || busyId === doc.id}
                    >
                      Editar
                    </button>
                    {doc.source && isHttpUrl(doc.source) ? (
                      <button
                        className="btn btn-small"
                        type="button"
                        onClick={() => void syncOne(doc)}
                        disabled={Boolean(busyId) || syncingAll}
                      >
                        {busyId === doc.id ? 'Lendo link...' : 'Sincronizar link'}
                      </button>
                    ) : null}
                    <button
                      className="btn btn-small btn-danger-ghost"
                      type="button"
                      onClick={() => void remove(doc)}
                      disabled={busyId === doc.id || syncingAll}
                    >
                      Excluir
                    </button>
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
