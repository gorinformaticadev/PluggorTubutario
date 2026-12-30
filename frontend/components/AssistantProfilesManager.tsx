'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';

interface AssistantProfile {
  id: string;
  name: string;
  description: string;
  prompt: string;
  builtin?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

interface ProfilesResponse {
  profiles: AssistantProfile[];
  activeId: string;
}

export default function AssistantProfilesManager() {
  const [profiles, setProfiles] = useState<AssistantProfile[]>([]);
  const [activeId, setActiveId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [drafts, setDrafts] = useState<Record<string, { name: string; description: string; prompt: string }>>({});

  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newPrompt, setNewPrompt] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<ProfilesResponse>('/api/admin/assistant/profiles');
      setProfiles(res.profiles);
      setActiveId(res.activeId);
      setDrafts(
        Object.fromEntries(
          res.profiles.map((p) => [p.id, { name: p.name, description: p.description, prompt: p.prompt }]),
        ),
      );
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar perfis.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(id: string, action: () => Promise<string | void>) {
    setError('');
    setNotice('');
    setBusy(id);
    try {
      const msg = await action();
      if (typeof msg === 'string' && msg) setNotice(msg);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro inesperado.');
    } finally {
      setBusy('');
    }
  }

  function updateDraft(id: string, patch: Partial<{ name: string; description: string; prompt: string }>) {
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  async function saveProfile(profile: AssistantProfile) {
    const draft = drafts[profile.id];
    await run(`save:${profile.id}`, async () => {
      await apiFetch(`/api/admin/assistant/profiles/${profile.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: draft.name.trim(),
          description: draft.description.trim(),
          prompt: draft.prompt.trim(),
        }),
      });
      return `Perfil "${draft.name.trim()}" salvo.`;
    });
  }

  async function activate(profile: AssistantProfile) {
    await run(`active:${profile.id}`, async () => {
      await apiFetch('/api/admin/assistant/active-profile', {
        method: 'PUT',
        body: JSON.stringify({ profileId: profile.id }),
      });
      return `Perfil ativo: ${profile.name}. O chat passa a usar esta personalidade.`;
    });
  }

  async function removeProfile(profile: AssistantProfile) {
    if (!window.confirm(`Excluir o perfil ${profile.name}?`)) return;
    await run(`del:${profile.id}`, async () => {
      await apiFetch(`/api/admin/assistant/profiles/${profile.id}`, { method: 'DELETE' });
      return `Perfil ${profile.name} excluído.`;
    });
  }

  async function createProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newName.trim() || !newPrompt.trim()) {
      setError('Informe o nome e o prompt de personalidade.');
      return;
    }
    await run('new', async () => {
      await apiFetch('/api/admin/assistant/profiles', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          description: newDescription.trim(),
          prompt: newPrompt.trim(),
        }),
      });
      setNewName('');
      setNewDescription('');
      setNewPrompt('');
      return 'Perfil criado. Ative-o para começar a usar.';
    });
  }

  return (
    <section className="panel">
      <h2>Perfis do assistente (personalidade)</h2>
      <p className="hint">
        Cada perfil guarda um prompt que define como o assistente fala, cumprimenta e responde. Os perfis
        ficam salvos no banco local. O perfil ativo vale para todas as conversas: ele também orienta
        respostas diretas a cumprimentos, como &quot;oi&quot;, sem disparar pesquisa.
      </p>

      {notice ? (
        <div className="alert alert-ok" role="status">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}

      {loading ? (
        <p className="hint">Carregando...</p>
      ) : (
        <div className="stack">
          {profiles.map((profile) => {
            const draft = drafts[profile.id] ?? { name: profile.name, description: profile.description, prompt: profile.prompt };
            const isActive = profile.id === activeId;
            return (
              <div key={profile.id} className="card">
                <div className="section-head">
                  <div>
                    <strong>{profile.name}</strong>{' '}
                    {isActive ? <span className="badge badge-ok">Perfil ativo</span> : null}
                    {profile.builtin ? <span className="badge badge-info">Padrão</span> : null}
                  </div>
                  <div className="actions">
                    {!isActive ? (
                      <button className="btn btn-small btn-primary" type="button" disabled={busy !== ''} onClick={() => void activate(profile)}>
                        Usar este perfil
                      </button>
                    ) : null}
                    <button className="btn btn-small btn-ghost" type="button" disabled={busy !== ''} onClick={() => void removeProfile(profile)}>
                      Excluir
                    </button>
                  </div>
                </div>
                <label className="field">
                  <span>Nome</span>
                  <input type="text" value={draft.name} onChange={(e) => updateDraft(profile.id, { name: e.target.value })} />
                </label>
                <label className="field">
                  <span>Descrição curta</span>
                  <input type="text" value={draft.description} onChange={(e) => updateDraft(profile.id, { description: e.target.value })} />
                </label>
                <label className="field">
                  <span>Prompt de personalidade</span>
                  <textarea
                    rows={5}
                    value={draft.prompt}
                    onChange={(e) => updateDraft(profile.id, { prompt: e.target.value })}
                  />
                </label>
                <div className="actions">
                  <button className="btn btn-small btn-primary" type="button" disabled={busy !== ''} onClick={() => void saveProfile(profile)}>
                    Salvar perfil
                  </button>
                </div>
              </div>
            );
          })}

          <form className="card" onSubmit={createProfile} noValidate>
            <strong>Novo perfil</strong>
            <label className="field">
              <span>Nome</span>
              <input type="text" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Ex.: Atendente Cordial" />
            </label>
            <label className="field">
              <span>Descrição curta</span>
              <input type="text" value={newDescription} onChange={(e) => setNewDescription(e.target.value)} placeholder="Ex.: Simpático e direto" />
            </label>
            <label className="field">
              <span>Prompt de personalidade</span>
              <textarea
                rows={5}
                value={newPrompt}
                onChange={(e) => setNewPrompt(e.target.value)}
                placeholder="Descreva como o assistente se chama, como fala, o tom e o estilo das respostas."
              />
            </label>
            <div className="actions">
              <button className="btn btn-small btn-primary" type="submit" disabled={busy !== ''}>
                Criar perfil
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
