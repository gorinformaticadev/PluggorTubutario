'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';

type OrgOption = { id: string; name: string; role: string };

type DeletionRequest = {
  id: string;
  subjectType: string;
  status: string;
  attempts: number;
  lastError: string | null;
  orgId: string | null;
  createdAt: string;
  completedAt: string | null;
};

type AuditEvent = {
  id: string;
  orgId: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata: string | null;
  createdAt: string;
  actorLink?: { actorType?: string; actorUserId?: string | null } | null;
};

function formatDate(value: string | null): string {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('pt-BR');
}

function statusBadge(status: string): string {
  if (status === 'completed') return 'badge badge-ok';
  if (status === 'failed') return 'badge badge-warn';
  if (status === 'processing') return 'badge badge-info';
  return 'badge badge-off';
}

export default function AuditManager({ isGlobalAdmin }: { isGlobalAdmin: boolean }) {
  const [orgs, setOrgs] = useState<OrgOption[]>([]);
  const [orgId, setOrgId] = useState('');
  const [deletions, setDeletions] = useState<DeletionRequest[]>([]);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loadingDeletions, setLoadingDeletions] = useState(true);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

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
      setOrgs(normalized.filter((o) => isGlobalAdmin || o.role === 'ADMIN'));
    } catch {
      // Sem organizações administrativas: ainda é possível ver as próprias exclusões.
    }
  }, [isGlobalAdmin]);

  const loadDeletions = useCallback(async () => {
    setLoadingDeletions(true);
    try {
      const params = new URLSearchParams();
      if (orgId) params.set('orgId', orgId);
      const query = params.toString();
      const data = await apiFetch<DeletionRequest[]>(`/api/deletion/requests${query ? `?${query}` : ''}`);
      setDeletions(Array.isArray(data) ? data : []);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar exclusões.');
    } finally {
      setLoadingDeletions(false);
    }
  }, [orgId]);

  const loadEvents = useCallback(async () => {
    if (!orgId && !isGlobalAdmin) {
      setEvents([]);
      return;
    }
    setLoadingEvents(true);
    try {
      const params = new URLSearchParams();
      if (orgId) params.set('orgId', orgId);
      params.set('limit', '100');
      const data = await apiFetch<AuditEvent[]>(`/api/audit/events?${params.toString()}`);
      setEvents(Array.isArray(data) ? data : []);
    } catch (err) {
      setEvents([]);
      setError(err instanceof Error ? err.message : 'Falha ao carregar auditoria.');
    } finally {
      setLoadingEvents(false);
    }
  }, [orgId, isGlobalAdmin]);

  useEffect(() => {
    void loadOrgs();
  }, [loadOrgs]);

  useEffect(() => {
    void loadDeletions();
    void loadEvents();
  }, [loadDeletions, loadEvents]);

  async function processDeletion(item: DeletionRequest) {
    if (!window.confirm(`Reprocessar a solicitação de exclusão (${item.subjectType})?`)) return;
    setBusyId(item.id);
    setError('');
    setSuccess('');
    try {
      const result = await apiFetch<{ status: string; lastError?: string | null }>(
        `/api/deletion/requests/${item.id}/process`,
        { method: 'POST' },
      );
      if (result.status === 'completed') {
        setSuccess('Solicitação concluída.');
      } else {
        setError(`Status: ${result.status}${result.lastError ? ` — ${result.lastError}` : ''}`);
      }
      await loadDeletions();
      await loadEvents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao reprocessar exclusão.');
    } finally {
      setBusyId('');
    }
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

      {orgs.length > 0 ? (
        <section className="panel">
          <label className="field">
            <span>Organização</span>
            <select value={orgId} onChange={(e) => setOrgId(e.target.value)}>
              <option value="">{isGlobalAdmin ? 'Todas (plataforma)' : 'Minhas solicitações'}</option>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        </section>
      ) : null}

      <section className="panel">
        <div className="section-head">
          <div>
            <h2>Solicitações de exclusão</h2>
            <p className="hint">
              Falhas podem ser reprocessadas com segurança; solicitações concluídas são idempotentes.
            </p>
          </div>
          <button className="btn btn-small" type="button" onClick={() => void loadDeletions()}>
            Atualizar
          </button>
        </div>
        {loadingDeletions ? (
          <p className="hint">Carregando...</p>
        ) : deletions.length === 0 ? (
          <div className="empty-state">
            <strong>Nenhuma solicitação de exclusão.</strong>
            <p>Solicite a exclusão definitiva pela página de Memória.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Tipo</th>
                  <th>Status</th>
                  <th>Tentativas</th>
                  <th>Último erro</th>
                  <th>Criada em</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {deletions.map((item) => (
                  <tr key={item.id}>
                    <td>{item.subjectType}</td>
                    <td>
                      <span className={statusBadge(item.status)}>{item.status}</span>
                    </td>
                    <td>{item.attempts}</td>
                    <td>{item.lastError || '-'}</td>
                    <td>{formatDate(item.createdAt)}</td>
                    <td className="actions">
                      {item.status !== 'completed' ? (
                        <button
                          className="btn btn-small"
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => void processDeletion(item)}
                        >
                          {busyId === item.id ? 'Processando...' : 'Reprocessar'}
                        </button>
                      ) : (
                        <span className="hint">Concluída</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="section-head">
          <div>
            <h2>Eventos de auditoria</h2>
            <p className="hint">
              Eventos são append-only e não armazenam dados sensíveis em claro. Selecione uma
              organização para consultar.
            </p>
          </div>
          <button className="btn btn-small" type="button" onClick={() => void loadEvents()}>
            Atualizar
          </button>
        </div>
        {!orgId && !isGlobalAdmin ? (
          <p className="hint">Selecione uma organização em que você seja ADMIN para ver os eventos.</p>
        ) : loadingEvents ? (
          <p className="hint">Carregando...</p>
        ) : events.length === 0 ? (
          <div className="empty-state">
            <strong>Nenhum evento encontrado.</strong>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Ação</th>
                  <th>Recurso</th>
                  <th>Ator</th>
                  <th>Metadados</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td>{formatDate(ev.createdAt)}</td>
                    <td>{ev.action}</td>
                    <td>
                      {ev.resourceType} · {ev.resourceId}
                    </td>
                    <td>
                      {ev.actorLink?.actorType ?? 'system'}
                      {ev.actorLink?.actorUserId ? ` · ${ev.actorLink.actorUserId}` : ''}
                    </td>
                    <td>{ev.metadata || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
