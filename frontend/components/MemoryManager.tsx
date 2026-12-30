'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';

type PersonalMemory = {
  id: string;
  kind: string;
  title: string | null;
  content: string;
  category: string | null;
  importance: number;
  status: string;
  originOrgId?: string | null;
  createdAt: string;
};

type OrgMemory = {
  id: string;
  orgId: string;
  title: string | null;
  content: string;
  status: string;
  createdAt: string;
};

type OrgOption = { id: string; name: string; role: string };

type Tab = 'personal' | 'org';

export default function MemoryManager() {
  const [tab, setTab] = useState<Tab>('personal');
  const [orgs, setOrgs] = useState<OrgOption[]>([]);
  const [selectedOrg, setSelectedOrg] = useState('');

  const [mems, setMems] = useState<PersonalMemory[]>([]);
  const [orgMems, setOrgMems] = useState<OrgMemory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState('');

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
      if (normalized.length > 0) {
        setSelectedOrg((prev) => prev || normalized[0].id);
      }
    } catch {
      // A lista de organizações é opcional para a memória pessoal.
    }
  }, []);

  const loadPersonal = useCallback(async () => {
    try {
      const data = await apiFetch<PersonalMemory[] | { memories?: PersonalMemory[] }>('/api/memory/user');
      setMems(Array.isArray(data) ? data : data?.memories ?? []);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao carregar memórias.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadOrg = useCallback(async () => {
    if (!selectedOrg) {
      setOrgMems([]);
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch<OrgMemory[]>(`/api/memory/org/${selectedOrg}`);
      setOrgMems(Array.isArray(data) ? data : []);
      setError('');
    } catch (err) {
      setOrgMems([]);
      setError(err instanceof Error ? err.message : 'Falha ao carregar memórias da organização.');
    } finally {
      setLoading(false);
    }
  }, [selectedOrg]);

  useEffect(() => {
    void loadOrgs();
    void loadPersonal();
  }, [loadOrgs, loadPersonal]);

  useEffect(() => {
    if (tab === 'org') void loadOrg();
  }, [tab, loadOrg]);

  const selectedOrgRole = orgs.find((o) => o.id === selectedOrg)?.role ?? 'USER';

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!content.trim()) return;
    if (tab === 'org' && !selectedOrg) {
      setError('Selecione uma organização.');
      return;
    }
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      if (tab === 'personal') {
        await apiFetch('/api/memory/user', {
          method: 'POST',
          body: JSON.stringify({ title: title || null, content, kind: 'episodic' }),
        });
        setSuccess('Memória pessoal criada.');
        await loadPersonal();
      } else {
        await apiFetch(`/api/memory/org/${selectedOrg}`, {
          method: 'POST',
          body: JSON.stringify({ title: title || null, content }),
        });
        setSuccess('Memória organizacional criada.');
        await loadOrg();
      }
      setTitle('');
      setContent('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao criar memória.');
    } finally {
      setSaving(false);
    }
  }

  async function removePersonal(id: string) {
    if (!window.confirm('Excluir esta memória pessoal?')) return;
    setBusyId(id);
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/memory/user/${id}`, { method: 'DELETE' });
      setSuccess('Memória excluída.');
      await loadPersonal();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao excluir.');
    } finally {
      setBusyId('');
    }
  }

  async function requestDeletion(subjectType: 'user_memory' | 'org_memory', subjectId: string, orgId?: string | null) {
    if (
      !window.confirm(
        'Solicitar exclusão definitiva? O conteúdo será expurgado do banco e não poderá ser recuperado.',
      )
    ) {
      return;
    }
    setBusyId(subjectId);
    setError('');
    setSuccess('');
    try {
      const result = await apiFetch<{ id: string; status: string; lastError?: string | null }>(
        '/api/deletion/request',
        {
          method: 'POST',
          body: JSON.stringify({
            subjectType,
            subjectId,
            ...(orgId ? { orgId } : {}),
            reason: 'Exclusão solicitada pelo usuário',
          }),
        },
      );
      if (result.status === 'completed') {
        setSuccess('Exclusão definitiva concluída.');
      } else {
        setError(
          `Solicitação registrada com status "${result.status}"${result.lastError ? `: ${result.lastError}` : ''}. Reprocesse em Auditoria.`,
        );
      }
      if (subjectType === 'user_memory') await loadPersonal();
      else await loadOrg();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao solicitar exclusão.');
    } finally {
      setBusyId('');
    }
  }

  async function removeOrg(mem: OrgMemory) {
    if (!window.confirm('Excluir esta memória organizacional?')) return;
    setBusyId(mem.id);
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/memory/org/${selectedOrg}/${mem.id}`, { method: 'DELETE' });
      setSuccess('Memória organizacional excluída.');
      await loadOrg();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao excluir.');
    } finally {
      setBusyId('');
    }
  }

  return (
    <div className="stack">
      <div className="filter-row">
        <button type="button" className={`chip${tab === 'personal' ? ' active' : ''}`} onClick={() => setTab('personal')}>
          Memória pessoal
        </button>
        <button type="button" className={`chip${tab === 'org' ? ' active' : ''}`} onClick={() => setTab('org')}>
          Memória organizacional
        </button>
      </div>

      {tab === 'org' ? (
        <section className="panel">
          <label className="field">
            <span>Organização</span>
            <select
              value={selectedOrg}
              onChange={(e) => {
                setSelectedOrg(e.target.value);
                setSuccess('');
                setError('');
              }}
            >
              {orgs.length === 0 ? <option value="">Nenhuma organização disponível</option> : null}
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({o.role})
                </option>
              ))}
            </select>
          </label>
          <p className="hint">
            A memória organizacional pertence à organização e exige vínculo ativo. A exclusão
            definitiva exige perfil ADMIN na organização.
          </p>
        </section>
      ) : (
        <p className="hint">A memória pessoal pertence somente a você e não é visível para outros usuários.</p>
      )}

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

      <form onSubmit={create} className="panel form">
        <h2>{tab === 'personal' ? 'Nova memória pessoal' : 'Nova memória organizacional'}</h2>
        <label className="field">
          <span>Título (opcional)</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        </label>
        <label className="field">
          <span>Conteúdo</span>
          <textarea
            className="input"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={4}
            maxLength={50000}
            required
          />
        </label>
        <div className="form-actions">
          <button
            className="btn btn-primary"
            type="submit"
            disabled={saving || (tab === 'org' && !selectedOrg)}
          >
            {saving ? 'Salvando...' : 'Criar'}
          </button>
        </div>
      </form>

      {loading ? <p className="hint">Carregando...</p> : null}

      {tab === 'personal' ? (
        <ul className="list">
          {mems.map((m) => (
            <li key={m.id} className="card">
              <strong>{m.title || '(sem título)'}</strong> <span className="muted">{m.kind}</span>
              <p>{m.content}</p>
              <div className="actions">
                <button className="btn btn-small btn-ghost" type="button" disabled={busyId === m.id} onClick={() => void removePersonal(m.id)}>
                  Excluir
                </button>
                <button
                  className="btn btn-small btn-danger-ghost"
                  type="button"
                  disabled={busyId === m.id}
                  onClick={() => void requestDeletion('user_memory', m.id, m.originOrgId ?? null)}
                >
                  Excluir definitivamente
                </button>
              </div>
            </li>
          ))}
          {!loading && mems.length === 0 ? <p className="muted">Nenhuma memória pessoal.</p> : null}
        </ul>
      ) : (
        <ul className="list">
          {orgMems.map((m) => (
            <li key={m.id} className="card">
              <strong>{m.title || '(sem título)'}</strong>
              <p>{m.content}</p>
              <div className="actions">
                {selectedOrgRole === 'ADMIN' ? (
                  <>
                    <button className="btn btn-small btn-ghost" type="button" disabled={busyId === m.id} onClick={() => void removeOrg(m)}>
                      Excluir
                    </button>
                    <button
                      className="btn btn-small btn-danger-ghost"
                      type="button"
                      disabled={busyId === m.id}
                      onClick={() => void requestDeletion('org_memory', m.id, selectedOrg)}
                    >
                      Excluir definitivamente
                    </button>
                  </>
                ) : (
                  <span className="hint">Exclusão restrita a ADMIN da organização.</span>
                )}
              </div>
            </li>
          ))}
          {!loading && selectedOrg && orgMems.length === 0 ? (
            <p className="muted">Nenhuma memória organizacional nesta organização.</p>
          ) : null}
        </ul>
      )}
    </div>
  );
}
