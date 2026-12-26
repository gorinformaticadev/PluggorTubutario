'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';

type OrgOption = { id: string; name: string; role: string };

type KnowledgeItem = {
  id: string;
  orgId: string | null;
  title: string;
  content: string;
  status: string;
  version: number;
  createdByUserId: string;
  approvedByUserId: string | null;
  approvedAt: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

const STATUS_LABEL: Record<string, string> = {
  draft: 'Rascunho',
  pending_review: 'Aguardando revisão',
  approved: 'Aprovado',
  published: 'Publicado',
  rejected: 'Rejeitado',
  archived: 'Arquivado',
};

function badgeClass(status: string): string {
  if (status === 'published' || status === 'approved') return 'badge badge-ok';
  if (status === 'pending_review') return 'badge badge-warn';
  if (status === 'rejected') return 'badge badge-off';
  if (status === 'draft') return 'badge badge-info';
  return 'badge badge-off';
}

function formatDate(value: string | null): string {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('pt-BR');
}

export default function GovernanceManager({
  isGlobalAdmin,
  currentUserId,
}: {
  isGlobalAdmin: boolean;
  currentUserId: string;
}) {
  const [orgs, setOrgs] = useState<OrgOption[]>([]);
  const [selectedOrg, setSelectedOrg] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');

  const loadOrgs = useCallback(async () => {
    try {
      const data = await apiFetch<unknown>('/api/organizations');
      const raw = Array.isArray(data) ? data : [];
      const normalized: OrgOption[] = raw.map((entry: any) => {
        if (entry?.org) {
          return { id: entry.org.id, name: entry.org.name, role: entry.role ?? 'USER' };
        }
        return { id: entry.id, name: entry.name, role: 'ADMIN' };
      });
      setOrgs(normalized);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar organizações.');
    }
  }, []);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedOrg) params.set('orgId', selectedOrg);
      if (statusFilter) params.set('status', statusFilter);
      const query = params.toString();
      const data = await apiFetch<KnowledgeItem[]>(`/api/governance/list${query ? `?${query}` : ''}`);
      setItems(Array.isArray(data) ? data : []);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar conteúdos.');
    } finally {
      setLoading(false);
    }
  }, [selectedOrg, statusFilter]);

  useEffect(() => {
    void loadOrgs();
  }, [loadOrgs]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const orgName = useCallback(
    (orgId: string | null) => {
      if (!orgId) return 'Global';
      return orgs.find((o) => o.id === orgId)?.name ?? orgId;
    },
    [orgs],
  );

  const manageRole = useCallback(
    (orgId: string | null) => {
      if (isGlobalAdmin) return true;
      if (!orgId) return false;
      const org = orgs.find((o) => o.id === orgId);
      return org?.role === 'ADMIN';
    },
    [isGlobalAdmin, orgs],
  );

  async function createDraft(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || !content.trim()) {
      setError('Informe título e conteúdo.');
      return;
    }
    if (!isGlobalAdmin && !selectedOrg) {
      setError('Selecione uma organização para criar o rascunho.');
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await apiFetch('/api/governance/draft', {
        method: 'POST',
        body: JSON.stringify({
          orgId: selectedOrg || null,
          title: title.trim(),
          content,
        }),
      });
      setTitle('');
      setContent('');
      setSuccess('Rascunho criado. Submeta para revisão quando estiver pronto.');
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao criar rascunho.');
    } finally {
      setSaving(false);
    }
  }

  async function runAction(item: KnowledgeItem, action: () => Promise<unknown>, okMessage: string) {
    setBusyId(item.id);
    setError('');
    setSuccess('');
    try {
      await action();
      setSuccess(okMessage);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na operação.');
    } finally {
      setBusyId('');
    }
  }

  function submit(item: KnowledgeItem) {
    void runAction(
      item,
      () => apiFetch(`/api/governance/submit/${item.id}`, { method: 'POST' }),
      'Conteúdo submetido para revisão.',
    );
  }

  function approve(item: KnowledgeItem) {
    if (!window.confirm(`Aprovar o conteúdo "${item.title}"?`)) return;
    void runAction(
      item,
      () => apiFetch(`/api/governance/approve/${item.id}`, { method: 'POST' }),
      'Conteúdo aprovado.',
    );
  }

  function publish(item: KnowledgeItem) {
    if (!window.confirm(`Publicar o conteúdo "${item.title}"? Ele ficará visível no escopo selecionado.`)) return;
    void runAction(
      item,
      () => apiFetch(`/api/governance/publish/${item.id}`, { method: 'POST' }),
      'Conteúdo publicado.',
    );
  }

  function reject(item: KnowledgeItem) {
    const reason = window.prompt('Motivo da rejeição (opcional):', '');
    if (reason === null) return;
    void runAction(
      item,
      () =>
        apiFetch(`/api/governance/reject/${item.id}`, {
          method: 'POST',
          body: JSON.stringify({ reason: reason.trim() || undefined }),
        }),
      'Conteúdo rejeitado.',
    );
  }

  function remove(item: KnowledgeItem) {
    if (!window.confirm(`Arquivar/remover o conteúdo "${item.title}"?`)) return;
    void runAction(
      item,
      () => apiFetch(`/api/governance/delete/${item.id}`, { method: 'POST' }),
      'Conteúdo arquivado.',
    );
  }

  return (
    <div className="stack">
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

      <section className="panel">
        <h2>Novo rascunho</h2>
        <p className="hint">
          O rascunho passa por submissão, revisão independente e aprovação antes de poder ser
          publicado. Autores não aprovam o próprio conteúdo.
        </p>
        <form className="form" onSubmit={createDraft} noValidate>
          <div className="form-grid-2">
            <label className="field">
              <span>Escopo</span>
              <select value={selectedOrg} onChange={(e) => setSelectedOrg(e.target.value)}>
                {isGlobalAdmin ? <option value="">Global (plataforma)</option> : null}
                {!isGlobalAdmin && orgs.length === 0 ? <option value="">Sem organizações</option> : null}
                {orgs
                  .filter((o) => isGlobalAdmin || o.role === 'USER' || o.role === 'ADMIN')
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="field">
              <span>Título</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={200}
                placeholder="Ex.: Regras gerais de IBS"
                required
              />
            </label>
          </div>
          <label className="field">
            <span>Conteúdo</span>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={8}
              placeholder="Conteúdo do conhecimento compartilhado..."
              required
            />
          </label>
          <div className="form-actions">
            <button className="btn btn-primary" type="submit" disabled={saving}>
              {saving ? 'Salvando...' : 'Criar rascunho'}
            </button>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="section-head">
          <div>
            <h2>Conhecimentos</h2>
            <p className="hint">{items.length} item(ns) exibido(s).</p>
          </div>
          <div className="filter-row">
            <select value={selectedOrg} onChange={(e) => setSelectedOrg(e.target.value)} aria-label="Filtrar por organização">
              <option value="">Todas as organizações</option>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filtrar por status">
              <option value="">Todos os status</option>
              {(isGlobalAdmin || manageRole(selectedOrg))
                ? Object.entries(STATUS_LABEL).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))
                : ['approved', 'published'].map((value) => (
                    <option key={value} value={value}>
                      {STATUS_LABEL[value]}
                    </option>
                  ))}
            </select>
            <button className="btn btn-small" type="button" onClick={() => void loadList()}>
              Atualizar
            </button>
          </div>
        </div>

        {loading ? (
          <p className="hint">Carregando...</p>
        ) : items.length === 0 ? (
          <div className="empty-state">
            <strong>Nenhum conteúdo encontrado.</strong>
            <p>Crie um rascunho ou ajuste os filtros.</p>
          </div>
        ) : (
          <ul className="list">
            {items.map((item) => {
              const isAuthor = item.createdByUserId === currentUserId;
              const canManage = manageRole(item.orgId);
              const busy = busyId === item.id;
              return (
                <li key={item.id} className="item" style={{ display: 'block' }}>
                  <div className="section-head">
                    <div>
                      <strong>{item.title}</strong>{' '}
                      <span className={badgeClass(item.status)}>
                        {STATUS_LABEL[item.status] ?? item.status}
                      </span>{' '}
                      <span className="badge badge-off">v{item.version}</span>
                    </div>
                    <span className="hint">{orgName(item.orgId)}</span>
                  </div>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{item.content}</p>
                  <p className="hint">
                    Criado em {formatDate(item.createdAt)}
                    {item.approvedAt ? ` · Aprovado em ${formatDate(item.approvedAt)}` : ''}
                    {item.publishedAt ? ` · Publicado em ${formatDate(item.publishedAt)}` : ''}
                    {isAuthor ? ' · Você é o autor' : ''}
                  </p>
                  <div className="actions">
                    {isAuthor && ['draft', 'rejected'].includes(item.status) ? (
                      <button className="btn btn-small btn-primary" type="button" disabled={busy} onClick={() => submit(item)}>
                        Submeter para revisão
                      </button>
                    ) : null}
                    {canManage && item.status === 'pending_review' && !isAuthor ? (
                      <>
                        <button className="btn btn-small btn-primary" type="button" disabled={busy} onClick={() => approve(item)}>
                          Aprovar
                        </button>
                        <button className="btn btn-small" type="button" disabled={busy} onClick={() => reject(item)}>
                          Rejeitar
                        </button>
                      </>
                    ) : null}
                    {canManage && item.status === 'approved' ? (
                      <button className="btn btn-small btn-primary" type="button" disabled={busy} onClick={() => publish(item)}>
                        Publicar
                      </button>
                    ) : null}
                    {((isAuthor && ['draft', 'rejected'].includes(item.status)) || canManage) ? (
                      <button className="btn btn-small btn-danger-ghost" type="button" disabled={busy} onClick={() => remove(item)}>
                        Arquivar
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
