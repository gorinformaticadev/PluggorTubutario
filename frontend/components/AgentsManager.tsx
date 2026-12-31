'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '@/lib/client';

type Organization = { id: string; name: string; role: string };
type Agent = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  knowledgeScopes: string[];
  allowedTools: string[];
  allowWebSearch: boolean;
  requireCitations: boolean;
};
type Grant = {
  principalType: 'user' | 'application';
  principalId: string;
  orgId: string;
  agentId: string;
  actions: string[];
  active: boolean;
};
type Document = { id: string; orgId: string | null; title: string };
type Member = { userId: string; role: string; user: { phone: string } };
type Assignment = { agentId: string; documents: { documentId: string; enabled: boolean }[] };
type Credential = { id: string; applicationId: string; active: boolean; expiresAt: string | null };
type ApplicationQuota = { applicationId: string; requestsPerMinute: number; requestsPerDay: number; updatedAt: string };
type Management = {
  agents: Agent[];
  grants: Grant[];
  documents: Document[];
  members: Member[];
  assignments: Assignment[];
  credentials: Credential[];
  quotas: ApplicationQuota[];
};
type AgentAnswer = {
  status: string;
  answer: string;
  sources: { id: string; title: string; url: string | null }[];
  conversationId: string;
};
type ConversationSummary = { id: string; title: string; updatedAt: string };
type ConversationMessage = { role: 'user' | 'assistant'; content: string; sources: AgentAnswer['sources'] };
type AgentMemory = { id: string; scopeType: 'user' | 'organization'; title: string | null; content: string; updatedAt: string };

function organizationList(payload: unknown): Organization[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((entry: any) => {
    const org = entry?.org ?? entry;
    if (typeof org?.id !== 'string' || typeof org?.name !== 'string') return [];
    return [{ id: org.id, name: org.name, role: entry?.role ?? 'ADMIN' }];
  });
}

function publicSourceUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function parseList(value: string): string[] {
  const items = value.split(/[\n,]/).map((item) => item.trim()).filter(Boolean);
  return items.filter((item, index) => items.indexOf(item) === index);
}

export default function AgentsManager({ isPlatformAdmin }: { isPlatformAdmin: boolean }) {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [orgId, setOrgId] = useState('');
  const [agents, setAgents] = useState<Agent[]>([]);
  const [chatAgentIds, setChatAgentIds] = useState<string[]>([]);
  const [management, setManagement] = useState<Management | null>(null);
  const [agentId, setAgentId] = useState('');
  const [conversationId, setConversationId] = useState('');
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationMessages, setConversationMessages] = useState<ConversationMessage[]>([]);
  const [agentMemories, setAgentMemories] = useState<AgentMemory[]>([]);
  const [agentMemoryForm, setAgentMemoryForm] = useState({ scopeType: 'user' as 'user' | 'organization', title: '', content: '' });
  const [question, setQuestion] = useState('');
  const [allowWebSearch, setAllowWebSearch] = useState(false);
  const [allowTools, setAllowTools] = useState(false);
  const [answer, setAnswer] = useState<AgentAnswer | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [agentForm, setAgentForm] = useState({
    id: '',
    name: '',
    description: '',
    enabled: true,
    knowledgeScopes: 'global, organization',
    allowedTools: 'knowledge_search',
    allowWebSearch: false,
    requireCitations: true,
  });
  const [grantForm, setGrantForm] = useState({ userId: '', actions: 'chat, read_knowledge', active: true });
  const [applicationForm, setApplicationForm] = useState({
    applicationId: '',
    actions: 'chat',
    expiresAt: '',
  });
  const [quotaForm, setQuotaForm] = useState({ applicationId: '', requestsPerMinute: '30', requestsPerDay: '1000' });
  const [issuedCredential, setIssuedCredential] = useState<{ id: string; token: string } | null>(null);

  const selectedOrganization = organizations.find((org) => org.id === orgId);
  const canManage = isPlatformAdmin || ['ADMIN', 'SUPER_ADMIN'].includes(selectedOrganization?.role ?? '');
  const selectedAgent = agents.find((agent) => agent.id === agentId);
  const canChat = chatAgentIds.includes(agentId);
  const selectedAssignments = useMemo(
    () => management?.assignments.find((item) => item.agentId === agentId)?.documents ?? [],
    [management, agentId],
  );

  const loadOrganizations = useCallback(async () => {
    const payload = await apiFetch<unknown>('/api/organizations');
    const normalized = organizationList(payload);
    setOrganizations(normalized);
    setOrgId((current) => current || normalized[0]?.id || '');
    setLoading(false);
  }, []);

  const loadWorkspace = useCallback(async () => {
    if (!orgId) {
      setAgents([]);
      setManagement(null);
      return;
    }
    setLoading(true);
    setError('');
    try {
      let accessibleAgents: Agent[] = [];
      try {
        const accessible = await apiFetch<{ agents: Agent[] }>(`/api/v1/agents/${encodeURIComponent(orgId)}`);
        accessibleAgents = accessible.agents;
      } catch (err) {
        if (!canManage) throw err;
      }
      setChatAgentIds(accessibleAgents.map((agent) => agent.id));
      if (canManage) {
        const [snapshot, credentialList] = await Promise.all([
          apiFetch<Omit<Management, 'credentials'>>(`/api/v1/agents/${encodeURIComponent(orgId)}/manage`),
          apiFetch<{ credentials: Credential[]; quotas: ApplicationQuota[] }>(`/api/v1/applications/${encodeURIComponent(orgId)}`),
        ]);
        const fullSnapshot = { ...snapshot, credentials: credentialList.credentials, quotas: credentialList.quotas };
        setManagement(fullSnapshot);
        setAgents(fullSnapshot.agents);
      } else {
        setManagement(null);
        setAgents(accessibleAgents);
      }
    } catch (err) {
      setManagement(null);
      setAgents([]);
      setChatAgentIds([]);
      setError(err instanceof Error ? err.message : 'Não foi possível carregar os agentes.');
    } finally {
      setLoading(false);
    }
  }, [orgId, canManage]);

  useEffect(() => {
    loadOrganizations().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar organizações.');
      setLoading(false);
    });
  }, [loadOrganizations]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    if (!agents.some((agent) => agent.id === agentId)) setAgentId(agents[0]?.id ?? '');
  }, [agents, agentId]);

  useEffect(() => {
    setConversationId('');
    setConversationMessages([]);
    setConversations([]);
  }, [orgId, agentId]);

  useEffect(() => {
    if (!orgId || !agentId || !canChat) return;
    apiFetch<{ conversations: ConversationSummary[] }>(
      `/api/v1/agents/${encodeURIComponent(agentId)}/conversations?orgId=${encodeURIComponent(orgId)}`,
    ).then((result) => setConversations(result.conversations))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Falha ao carregar conversas.'));
  }, [orgId, agentId, canChat]);

  useEffect(() => {
    setAgentMemories([]);
    setAgentMemoryForm({ scopeType: 'user', title: '', content: '' });
    if (!orgId || !agentId || !canChat) return;
    let active = true;
    apiFetch<{ memories: AgentMemory[] }>(
      `/api/v1/agents/${encodeURIComponent(agentId)}/memories?orgId=${encodeURIComponent(orgId)}`,
    ).then((result) => {
      if (active) setAgentMemories(result.memories);
    }).catch((err: unknown) => {
      if (active) setError(err instanceof Error ? err.message : 'Falha ao carregar memórias do agente.');
    });
    return () => { active = false; };
  }, [orgId, agentId, canChat]);

  async function runAction(action: () => Promise<unknown>, message: string) {
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await action();
      setSuccess(message);
      await loadWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'A operação não foi concluída.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleGrant(grant: Grant) {
    await runAction(async () => {
      const body = {
        orgId,
        actions: grant.actions,
        active: !grant.active,
        ...(grant.principalType === 'user'
          ? { userId: grant.principalId }
          : { applicationId: grant.principalId }),
      };
      const endpoint = grant.principalType === 'user'
        ? `/api/v1/agents/${encodeURIComponent(grant.agentId)}/grants`
        : '/api/v1/applications/grants';
      await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({ ...body, ...(grant.principalType === 'application' ? { agentId: grant.agentId } : {}) }),
      });
    }, grant.active ? 'Concessão revogada.' : 'Concessão reativada.');
  }

  async function chat(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!orgId || !agentId || !question.trim()) return;
    setSaving(true);
    setError('');
    setSuccess('');
    setAnswer(null);
    try {
      const result = await apiFetch<AgentAnswer>(`/api/v1/agents/${encodeURIComponent(agentId)}/chat`, {
        method: 'POST',
        body: JSON.stringify({
          question: question.trim(),
          orgId,
          allowWebSearch,
          allowTools,
          ...(conversationId ? { conversationId } : {}),
        }),
      });
      setAnswer(result);
      setConversationId(result.conversationId);
      setConversationMessages((messages) => [
        ...messages,
        { role: 'user', content: question.trim(), sources: [] },
        { role: 'assistant', content: result.answer, sources: result.sources },
      ]);
      const updated = await apiFetch<{ conversations: ConversationSummary[] }>(
        `/api/v1/agents/${encodeURIComponent(agentId)}/conversations?orgId=${encodeURIComponent(orgId)}`,
      );
      setConversations(updated.conversations);
      setQuestion('');
      setAllowWebSearch(false);
      setAllowTools(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao consultar o agente.');
    } finally {
      setSaving(false);
    }
  }

  async function openConversation(id: string) {
    if (!id) {
      setConversationId('');
      setConversationMessages([]);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const conversation = await apiFetch<{ messages: ConversationMessage[] }>(
        `/api/v1/agents/${encodeURIComponent(agentId)}/conversations/${encodeURIComponent(id)}?orgId=${encodeURIComponent(orgId)}`,
      );
      setConversationId(id);
      setConversationMessages(conversation.messages);
      setAnswer(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao abrir conversa.');
    } finally {
      setSaving(false);
    }
  }

  async function deleteConversation() {
    if (!conversationId || !window.confirm('Excluir esta conversa e o histórico associado?')) return;
    setSaving(true);
    setError('');
    try {
      await apiFetch(
        `/api/v1/agents/${encodeURIComponent(agentId)}/conversations/${encodeURIComponent(conversationId)}?orgId=${encodeURIComponent(orgId)}`,
        { method: 'DELETE' },
      );
      setConversationId('');
      setConversationMessages([]);
      setConversations((items) => items.filter((item) => item.id !== conversationId));
      setSuccess('Conversa excluída.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao excluir conversa.');
    } finally {
      setSaving(false);
    }
  }

  async function saveAgentMemory(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!orgId || !agentId || !agentMemoryForm.content.trim()) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const result = await apiFetch<{ memory: AgentMemory }>(
        `/api/v1/agents/${encodeURIComponent(agentId)}/memories?orgId=${encodeURIComponent(orgId)}`,
        {
          method: 'POST',
          body: JSON.stringify({
            scopeType: agentMemoryForm.scopeType,
            title: agentMemoryForm.title.trim() || undefined,
            content: agentMemoryForm.content.trim(),
          }),
        },
      );
      setAgentMemories((items) => [result.memory, ...items]);
      setAgentMemoryForm((form) => ({ ...form, title: '', content: '' }));
      setSuccess('Memória do agente salva.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao salvar memória do agente.');
    } finally {
      setSaving(false);
    }
  }

  async function deleteAgentMemory(memory: AgentMemory) {
    if (!window.confirm('Excluir esta memória contextual?')) return;
    setSaving(true);
    setError('');
    try {
      await apiFetch(
        `/api/v1/agents/${encodeURIComponent(agentId)}/memories/${encodeURIComponent(memory.id)}?orgId=${encodeURIComponent(orgId)}`,
        { method: 'DELETE' },
      );
      setAgentMemories((items) => items.filter((item) => item.id !== memory.id));
      setSuccess('Memória do agente excluída.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao excluir memória do agente.');
    } finally {
      setSaving(false);
    }
  }

  async function saveAgent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!orgId) return;
    await runAction(async () => {
      await apiFetch(`/api/v1/agents/${encodeURIComponent(orgId)}/manage`, {
        method: 'POST',
        body: JSON.stringify({
          ...agentForm,
          knowledgeScopes: parseList(agentForm.knowledgeScopes),
          allowedTools: parseList(agentForm.allowedTools),
        }),
      });
    }, 'Configuração do agente salva.');
  }

  async function saveUserGrant(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!agentId || !orgId || !grantForm.userId) return;
    await runAction(async () => {
      await apiFetch(`/api/v1/agents/${encodeURIComponent(agentId)}/grants`, {
        method: 'POST',
        body: JSON.stringify({
          orgId,
          userId: grantForm.userId,
          actions: parseList(grantForm.actions),
          active: grantForm.active,
        }),
      });
    }, 'Permissões do usuário atualizadas.');
  }

  async function toggleDocument(documentId: string, enabled: boolean) {
    if (!agentId || !orgId) return;
    await runAction(async () => {
      const endpoint = enabled
        ? `/api/v1/agent-knowledge/${encodeURIComponent(agentId)}/revoke`
        : `/api/v1/agents/${encodeURIComponent(agentId)}/knowledge`;
      await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({ orgId, documentId }),
      });
    }, enabled ? 'Documento revogado para o agente.' : 'Documento autorizado para o agente.');
  }

  async function grantApplication(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!agentId || !orgId || !applicationForm.applicationId.trim()) return;
    await runAction(async () => {
      await apiFetch('/api/v1/applications/grants', {
        method: 'POST',
        body: JSON.stringify({
          orgId,
          applicationId: applicationForm.applicationId.trim(),
          agentId,
          actions: parseList(applicationForm.actions),
          active: true,
        }),
      });
    }, 'Permissões da aplicação atualizadas.');
  }

  async function issueCredential(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!orgId || !applicationForm.applicationId.trim()) return;
    setSaving(true);
    setError('');
    setSuccess('');
    setIssuedCredential(null);
    try {
      const expiresAt = applicationForm.expiresAt || new Date(Date.now() + 30 * 86400000).toISOString();
      const result = await apiFetch<{ id: string; token: string }>('/api/v1/applications/issue', {
        method: 'POST',
        body: JSON.stringify({ orgId, applicationId: applicationForm.applicationId.trim(), expiresAt }),
      });
      setIssuedCredential(result);
      setSuccess('Credencial emitida. Copie-a agora; ela não será exibida novamente.');
      try {
        const credentialList = await apiFetch<{ credentials: Credential[]; quotas: ApplicationQuota[] }>(`/api/v1/applications/${encodeURIComponent(orgId)}`);
        setManagement((current) => current ? { ...current, credentials: credentialList.credentials, quotas: credentialList.quotas } : current);
      } catch {
        setError('Credencial emitida, mas a lista de credenciais não pôde ser atualizada.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível emitir a credencial.');
    } finally {
      setSaving(false);
    }
  }

  async function saveApplicationQuota(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!orgId || !quotaForm.applicationId.trim()) return;
    await runAction(async () => {
      await apiFetch('/api/v1/applications/quotas', {
        method: 'POST',
        body: JSON.stringify({
          orgId,
          applicationId: quotaForm.applicationId.trim(),
          requestsPerMinute: Number(quotaForm.requestsPerMinute),
          requestsPerDay: Number(quotaForm.requestsPerDay),
        }),
      });
    }, 'Limites da aplicação atualizados.');
  }

  async function revokeCredential() {
    if (!orgId || !issuedCredential) return;
    await runAction(async () => {
      await apiFetch('/api/v1/applications/revoke', {
        method: 'POST',
        body: JSON.stringify({ orgId, credentialId: issuedCredential.id }),
      });
      setIssuedCredential(null);
    }, 'Credencial revogada.');
  }

  return (
    <div className="stack">
      {error ? <div className="alert alert-error" role="alert">{error}</div> : null}
      {success ? <div className="alert alert-ok" role="status">{success}</div> : null}

      <section className="card">
        <div className="section-head">
          <div>
            <h2 className="section-title">Organização e agente</h2>
            <p className="hint">A lista de agentes respeita as concessões do seu usuário.</p>
          </div>
        </div>
        <div className="form-grid-2">
          <label className="field">
            Organização
            <select value={orgId} onChange={(event) => setOrgId(event.target.value)} disabled={loading}>
              <option value="">Selecione uma organização</option>
              {organizations.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
            </select>
          </label>
          <label className="field">
            Agente
            <select value={agentId} onChange={(event) => setAgentId(event.target.value)} disabled={!agents.length}>
              <option value="">Selecione um agente autorizado</option>
              {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
            </select>
          </label>
        </div>
        {loading ? <p className="hint">Carregando…</p> : null}
        {!loading && orgId && !agents.length ? <p className="hint">Nenhum agente autorizado para esta organização.</p> : null}
      </section>

      {selectedAgent ? (
        <section className="card">
          <h2 className="section-title">Conversa com {selectedAgent.name}</h2>
          <p className="hint">{selectedAgent.description}</p>
          {!canChat ? <p className="alert alert-warn">Seu usuário não tem concessão de chat para este agente.</p> : null}
          {canChat ? (
            <div className="form-grid-2">
              <label className="field">Histórico de conversas
                <select value={conversationId} onChange={(event) => void openConversation(event.target.value)}>
                  <option value="">Nova conversa</option>
                  {conversations.map((conversation) => (
                    <option key={conversation.id} value={conversation.id}>
                      {conversation.title} · {new Date(conversation.updatedAt).toLocaleString('pt-BR')}
                    </option>
                  ))}
                </select>
              </label>
              {conversationId ? <button className="btn btn-danger-ghost" type="button" onClick={() => void deleteConversation()} disabled={saving}>Excluir conversa</button> : null}
            </div>
          ) : null}
          {conversationMessages.map((message, index) => (
            <article className="agent-answer" key={`${message.role}-${index}`}>
              <strong>{message.role === 'user' ? 'Você' : selectedAgent.name}</strong>
              <p>{message.content}</p>
              {message.sources?.length ? (
                <ul className="list">
                  {message.sources.map((source) => (
                    <li className="item" key={`${index}-${source.id}`}>
                      <span>[{source.id}] {source.title}</span>
                    {publicSourceUrl(source.url) ? <a href={publicSourceUrl(source.url)!} target="_blank" rel="noreferrer">Fonte</a> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </article>
          ))}
          <form className="form" onSubmit={chat}>
            <label className="field">
              Pergunta
              <textarea value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={8000} required />
            </label>
            {selectedAgent.allowWebSearch ? (
              <label>
                <input type="checkbox" checked={allowWebSearch} onChange={(event) => setAllowWebSearch(event.target.checked)} />
                Permitir pesquisa web somente para esta pergunta
              </label>
            ) : null}
            {selectedAgent.allowedTools.length ? (
              <label>
                <input type="checkbox" checked={allowTools} onChange={(event) => setAllowTools(event.target.checked)} />
                Permitir seleção de ferramenta de leitura somente para esta pergunta
              </label>
            ) : null}
            <div className="form-actions">
              <button className="btn btn-primary" type="submit" disabled={saving || !question.trim() || !canChat}>
                {saving ? 'Consultando…' : 'Consultar'}
              </button>
            </div>
          </form>
          {answer ? (
            <div className="agent-answer" aria-live="polite">
              <span className={`badge ${answer.status === 'answered' ? 'badge-ok' : 'badge-warn'}`}>{answer.status}</span>
              <p>{answer.answer}</p>
              {answer.sources.length ? (
                <ul className="list">
                  {answer.sources.map((source) => (
                    <li className="item" key={source.id}>
                      <span>[{source.id}] {source.title}</span>
                    {publicSourceUrl(source.url) ? <a href={publicSourceUrl(source.url)!} target="_blank" rel="noreferrer">Fonte</a> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          {canChat ? (
            <div className="stack">
              <div>
                <h3>Memória contextual deste agente</h3>
                <p className="hint">Memórias pessoais são privadas; as organizacionais são compartilhadas com quem tem acesso ao agente. Elas são mascaradas e não servem como evidência factual.</p>
              </div>
              {agentMemories.length ? (
                <ul className="list">
                  {agentMemories.map((memory) => (
                    <li className="item" key={memory.id}>
                      <span>
                        <strong>{memory.scopeType === 'user' ? 'Pessoal' : 'Organizacional'}</strong>
                        {memory.title ? ` · ${memory.title}` : ''}
                        <br />{memory.content}
                      </span>
                      {(memory.scopeType === 'user' || canManage) ? (
                        <button className="btn btn-danger-ghost" type="button" onClick={() => void deleteAgentMemory(memory)} disabled={saving}>Excluir</button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : <p className="hint">Nenhuma memória específica para este agente.</p>}
              <form className="form" onSubmit={saveAgentMemory}>
                <label className="field">Escopo
                  <select
                    value={agentMemoryForm.scopeType}
                    onChange={(event) => setAgentMemoryForm((form) => ({
                      ...form,
                      scopeType: event.target.value === 'organization' ? 'organization' : 'user',
                    }))}
                  >
                    <option value="user">Pessoal</option>
                    {canManage ? <option value="organization">Organizacional</option> : null}
                  </select>
                </label>
                <label className="field">Título (opcional)
                  <input value={agentMemoryForm.title} onChange={(event) => setAgentMemoryForm((form) => ({ ...form, title: event.target.value }))} maxLength={120} />
                </label>
                <label className="field">Memória
                  <textarea value={agentMemoryForm.content} onChange={(event) => setAgentMemoryForm((form) => ({ ...form, content: event.target.value }))} maxLength={2000} required />
                </label>
                <button className="btn" type="submit" disabled={saving || !agentMemoryForm.content.trim()}>Salvar memória</button>
              </form>
            </div>
          ) : null}
        </section>
      ) : null}

      {canManage && management ? (
        <section className="card stack">
          <div>
            <h2 className="section-title">Administração de agentes</h2>
            <p className="hint">As permissões são limitadas à organização selecionada.</p>
          </div>

          {isPlatformAdmin ? (
            <form className="form" onSubmit={saveAgent}>
              <h3>Configuração</h3>
              <label className="field">Editar agente existente
                <select
                  value={agentForm.id}
                  onChange={(event) => {
                    if (!event.target.value) {
                      setAgentForm({
                        id: '',
                        name: '',
                        description: '',
                        enabled: true,
                        knowledgeScopes: 'global, organization',
                        allowedTools: 'knowledge_search',
                        allowWebSearch: false,
                        requireCitations: true,
                      });
                      return;
                    }
                    const agent = agents.find((item) => item.id === event.target.value);
                    if (!agent) return;
                    setAgentForm({
                      ...agent,
                      knowledgeScopes: agent.knowledgeScopes.join(', '),
                      allowedTools: agent.allowedTools.join(', '),
                    });
                  }}
                >
                  <option value="">Novo agente…</option>
                  {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name} ({agent.id})</option>)}
                </select>
              </label>
              <div className="form-grid-2">
                <label className="field">ID (ex.: tributai)
                  <input value={agentForm.id} onChange={(event) => setAgentForm({ ...agentForm, id: event.target.value })} pattern="[a-z][a-z0-9_-]{1,63}" required />
                </label>
                <label className="field">Nome
                  <input value={agentForm.name} onChange={(event) => setAgentForm({ ...agentForm, name: event.target.value })} maxLength={120} required />
                </label>
              </div>
              <label className="field">Descrição
                <textarea value={agentForm.description} onChange={(event) => setAgentForm({ ...agentForm, description: event.target.value })} maxLength={1000} required />
              </label>
              <div className="form-grid-2">
                <label className="field">Escopos de conhecimento (separados por vírgula)
                  <input value={agentForm.knowledgeScopes} onChange={(event) => setAgentForm({ ...agentForm, knowledgeScopes: event.target.value })} />
                </label>
                <label className="field">Ferramentas permitidas (separadas por vírgula)
                  <input value={agentForm.allowedTools} onChange={(event) => setAgentForm({ ...agentForm, allowedTools: event.target.value })} />
                </label>
              </div>
              <div className="form-grid-2">
                <label><input type="checkbox" checked={agentForm.enabled} onChange={(event) => setAgentForm({ ...agentForm, enabled: event.target.checked })} /> Ativo</label>
                <label><input type="checkbox" checked={agentForm.allowWebSearch} onChange={(event) => setAgentForm({ ...agentForm, allowWebSearch: event.target.checked })} /> Permite pesquisa web</label>
                <label><input type="checkbox" checked={agentForm.requireCitations} onChange={(event) => setAgentForm({ ...agentForm, requireCitations: event.target.checked })} /> Exige citações</label>
              </div>
              <button className="btn btn-primary" type="submit" disabled={saving || !orgId}>Salvar agente</button>
            </form>
          ) : null}

          <form className="form" onSubmit={saveUserGrant}>
            <h3>Permitir acesso de usuário</h3>
            <div className="form-grid-2">
              <label className="field">Membro
                <select value={grantForm.userId} onChange={(event) => setGrantForm({ ...grantForm, userId: event.target.value })} required>
                  <option value="">Selecione um membro</option>
                  {management.members.map((member) => <option key={member.userId} value={member.userId}>{member.user.phone} · {member.role}</option>)}
                </select>
              </label>
              <label className="field">Ações (chat, read_knowledge, execute_tool, manage)
                <input value={grantForm.actions} onChange={(event) => setGrantForm({ ...grantForm, actions: event.target.value })} />
              </label>
            </div>
            <button className="btn" type="submit" disabled={saving || !agentId || !grantForm.userId}>Conceder acesso</button>
          </form>

          <div className="form">
            <h3>Documentos autorizados</h3>
            {!management.documents.length ? <p className="hint">Não há documentos prontos nesta organização.</p> : null}
            <ul className="list">
              {management.documents.map((document) => {
                const enabled = selectedAssignments.some((item) => item.documentId === document.id && item.enabled);
                return (
                  <li className="item" key={document.id}>
                    <span>{document.title}</span>
                    <button className={`btn btn-small${enabled ? ' btn-danger-ghost' : ''}`} type="button" disabled={saving || !agentId} onClick={() => void toggleDocument(document.id, enabled)}>
                      {enabled ? 'Revogar' : 'Autorizar'}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <form className="form" onSubmit={grantApplication}>
            <h3>Permissão de aplicação</h3>
            <div className="form-grid-2">
              <label className="field">ID da aplicação
                <input value={applicationForm.applicationId} onChange={(event) => setApplicationForm({ ...applicationForm, applicationId: event.target.value })} maxLength={100} required />
              </label>
              <label className="field">Ações
                <input value={applicationForm.actions} onChange={(event) => setApplicationForm({ ...applicationForm, actions: event.target.value })} />
              </label>
            </div>
            <button className="btn" type="submit" disabled={saving || !agentId}>Conceder acesso à aplicação</button>
          </form>

          <form className="form" onSubmit={saveApplicationQuota}>
            <h3>Limites de uso por aplicação</h3>
            <p className="hint">Aplicações sem configuração usam os limites globais do ambiente.</p>
            <div className="form-grid-2">
              <label className="field">ID da aplicação
                <input value={quotaForm.applicationId} onChange={(event) => setQuotaForm({ ...quotaForm, applicationId: event.target.value })} maxLength={100} required />
              </label>
              <label className="field">Requisições por minuto
                <input type="number" value={quotaForm.requestsPerMinute} onChange={(event) => setQuotaForm({ ...quotaForm, requestsPerMinute: event.target.value })} min={1} max={100000} required />
              </label>
              <label className="field">Requisições por dia
                <input type="number" value={quotaForm.requestsPerDay} onChange={(event) => setQuotaForm({ ...quotaForm, requestsPerDay: event.target.value })} min={1} max={10000000} required />
              </label>
            </div>
            <button className="btn" type="submit" disabled={saving}>Salvar limites</button>
            {management.quotas.length ? (
              <ul className="list">
                {management.quotas.map((quota) => (
                  <li className="item" key={quota.applicationId}>
                    <span>{quota.applicationId} · {quota.requestsPerMinute}/min · {quota.requestsPerDay}/dia</span>
                    <button className="btn btn-small" type="button" disabled={saving} onClick={() => {
                      void runAction(async () => {
                        await apiFetch('/api/v1/applications/quotas', {
                          method: 'DELETE',
                          body: JSON.stringify({ orgId, applicationId: quota.applicationId }),
                        });
                      }, 'Limites globais restaurados para a aplicação.');
                    }}>Restaurar padrão</button>
                  </li>
                ))}
              </ul>
            ) : <p className="hint">Nenhuma aplicação tem limites próprios.</p>}
          </form>

          <div>
            <h3>Credenciais existentes</h3>
            {management.credentials.length ? (
              <ul className="list">
                {management.credentials.map((credential) => (
                  <li className="item" key={credential.id}>
                    <span>{credential.applicationId} · {credential.id} · {credential.expiresAt ? new Date(credential.expiresAt).toLocaleString('pt-BR') : 'sem expiração'}</span>
                    {credential.active ? (
                      <button className="btn btn-small btn-danger-ghost" type="button" disabled={saving} onClick={() => {
                        void runAction(async () => {
                          await apiFetch('/api/v1/applications/revoke', {
                            method: 'POST',
                            body: JSON.stringify({ orgId, credentialId: credential.id }),
                          });
                        }, 'Credencial revogada.');
                      }}>Revogar</button>
                    ) : <span className="badge badge-off">inativa</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="hint">Nenhuma credencial emitida para esta organização.</p>}
          </div>

          <form className="form" onSubmit={issueCredential}>
            <h3>Credencial externa</h3>
            <div className="form-grid-2">
              <label className="field">ID da aplicação
                <input value={applicationForm.applicationId} onChange={(event) => setApplicationForm({ ...applicationForm, applicationId: event.target.value })} maxLength={100} required />
              </label>
              <label className="field">Expira em (opcional; padrão 30 dias)
                <input type="datetime-local" value={applicationForm.expiresAt} onChange={(event) => setApplicationForm({ ...applicationForm, expiresAt: event.target.value })} />
              </label>
            </div>
            <button className="btn" type="submit" disabled={saving}>Emitir credencial</button>
            {issuedCredential ? (
              <div className="alert alert-warn">
                <p>Guarde agora. O token não será persistido nem exibido novamente.</p>
                <code>{issuedCredential.token}</code>
                <div className="form-actions">
                  <button type="button" className="btn btn-small" onClick={() => {
                    navigator.clipboard.writeText(issuedCredential.token)
                      .then(() => setSuccess('Credencial copiada para a área de transferência.'))
                      .catch(() => setError('Não foi possível copiar automaticamente. Selecione o token e copie manualmente.'));
                  }}>Copiar token</button>
                  <button type="button" className="btn btn-small btn-danger-ghost" disabled={saving} onClick={() => void revokeCredential()}>Revogar agora</button>
                </div>
              </div>
            ) : null}
          </form>

          <div>
            <h3>Permissões cadastradas</h3>
            {management.grants.length ? (
              <ul className="list">
                {management.grants.map((grant) => (
                  <li className="item" key={`${grant.principalType}:${grant.principalId}:${grant.agentId}`}>
                    <span>{grant.agentId} · {grant.principalType} · {grant.principalId}</span>
                    <div className="form-actions">
                      <span className={`badge ${grant.active ? 'badge-ok' : 'badge-off'}`}>{grant.active ? grant.actions.join(', ') : 'inativo'}</span>
                      <button className="btn btn-small" type="button" disabled={saving} onClick={() => void toggleGrant(grant)}>{grant.active ? 'Revogar' : 'Reativar'}</button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="hint">Nenhuma concessão registrada.</p>}
          </div>
        </section>
      ) : null}
    </div>
  );
}
