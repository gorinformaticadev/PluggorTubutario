'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';

type ProviderStatus =
  | 'unknown'
  | 'connected'
  | 'disconnected'
  | 'invalid_credentials'
  | 'rate_limited'
  | 'unavailable'
  | 'disabled';

interface AiModel {
  id: string;
  providerId: string;
  name: string;
  kind: 'chat' | 'embedding' | string;
  manual: boolean;
  active: boolean;
}

interface AiProvider {
  id: string;
  name: string;
  category: string;
  type: string;
  baseUrl: string | null;
  hasKey: boolean;
  apiKeyLast4: string | null;
  keyUpdatedAt: string | null;
  active: boolean;
  timeoutMs: number;
  config: Record<string, unknown>;
  status: ProviderStatus;
  lastCheckedAt: string | null;
  lastError: string | null;
  monthlyTokenLimit: number | null;
  monthlyCostLimit: number | null;
  createdAt: string;
  updatedAt: string;
  models: AiModel[];
}

interface ToolConfig {
  purpose: string;
  label: string;
  group: 'llm' | 'embeddings' | 'search' | 'builtin';
  description: string;
  active: boolean;
  configured: boolean;
  primaryProviderId: string | null;
  primaryModelId: string | null;
  fallbackProviderId: string | null;
  fallbackModelId: string | null;
}

interface UsageLog {
  id: string;
  providerName: string | null;
  providerType: string | null;
  purpose: string;
  model: string | null;
  totalTokens: number | null;
  costUsd: number | null;
  latencyMs: number;
  ok: boolean;
  error: string | null;
  createdAt: string;
}

interface UsageSummary {
  providerId: string;
  providerName: string;
  calls: number;
  errors: number;
  totalTokens: number;
  costUsd: number;
  monthlyTokenLimit: number | null;
  monthlyCostLimit: number | null;
}

interface Overview {
  providers: AiProvider[];
  tools: ToolConfig[];
  usage: { summary: UsageSummary[]; logs: UsageLog[] };
  errors: UsageLog[];
  statusCounts: Record<string, number>;
}

const CATEGORY_LABELS: Record<string, string> = {
  llm: 'LLM (chat)',
  embeddings: 'Embeddings',
  search: 'Pesquisa',
  extraction: 'Extração',
  reranking: 'Reranking',
};

const TYPE_LABELS: Record<string, string> = {
  ollama: 'Ollama',
  openai_compatible: 'OpenAI-compatible',
  openrouter: 'OpenRouter',
  gemini: 'Google Gemini',
  tavily: 'Tavily',
  brave: 'Brave Search',
  exa: 'Exa',
};

const TYPES_BY_CATEGORY: Record<string, string[]> = {
  llm: ['ollama', 'openai_compatible', 'openrouter', 'gemini'],
  embeddings: ['ollama', 'openai_compatible', 'openrouter', 'gemini'],
  search: ['tavily', 'brave', 'exa'],
  extraction: [],
  reranking: [],
};

const STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  connected: { label: 'Conectado', cls: 'badge badge-ok' },
  unknown: { label: 'Não verificado', cls: 'badge badge-info' },
  disabled: { label: 'Desativada', cls: 'badge badge-off' },
  disconnected: { label: 'Desconectado', cls: 'badge badge-off' },
  invalid_credentials: { label: 'Credencial inválida', cls: 'badge badge-warn' },
  rate_limited: { label: 'Limite excedido', cls: 'badge badge-warn' },
  unavailable: { label: 'Serviço indisponível', cls: 'badge badge-warn' },
};

function formatDate(value: string | null): string {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('pt-BR');
}

function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined) return '-';
  return value.toLocaleString('pt-BR');
}

function formatCost(value: number | null | undefined): string {
  if (value === null || value === undefined) return '-';
  return `US$ ${value.toFixed(4)}`;
}

export default function AiIntegrationsManager() {
  const router = useRouter();
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');

  // Formulário de cadastro
  const [name, setName] = useState('');
  const [category, setCategory] = useState('llm');
  const [type, setType] = useState('ollama');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [timeoutMs, setTimeoutMs] = useState('30000');
  const [creating, setCreating] = useState(false);

  // Edição inline de provedor/credencial/modelos
  const [editId, setEditId] = useState('');
  const [editForm, setEditForm] = useState({
    name: '',
    baseUrl: '',
    timeoutMs: '30000',
    monthlyTokenLimit: '',
    monthlyCostLimit: '',
    configText: '',
  });
  const [credentialId, setCredentialId] = useState('');
  const [credentialValue, setCredentialValue] = useState('');
  const [modelProviderId, setModelProviderId] = useState('');
  const [modelName, setModelName] = useState('');
  const [modelKind, setModelKind] = useState('chat');
  const [modelsExpanded, setModelsExpanded] = useState<Record<string, boolean>>({});

  // Rascunho das ferramentas
  const [toolDrafts, setToolDrafts] = useState<Record<string, ToolConfig>>({});

  const handleError = useCallback(
    (err: unknown) => {
      const message = err instanceof Error ? err.message : 'Erro inesperado.';
      if (message.toLowerCase().includes('não autenticado') || message.toLowerCase().includes('sessão')) {
        router.replace('/login');
        router.refresh();
        return;
      }
      setError(message);
    },
    [router],
  );

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<Overview>('/api/admin/ai/overview');
      setData(res);
      setToolDrafts(Object.fromEntries(res.tools.map((t) => [t.purpose, { ...t }])));
      setError('');
    } catch (err) {
      handleError(err);
    } finally {
      setLoading(false);
    }
  }, [handleError]);

  useEffect(() => {
    void load();
  }, [load]);

  function categoryTypes(cat: string): string[] {
    return TYPES_BY_CATEGORY[cat] ?? [];
  }

  function changeCategory(next: string) {
    setCategory(next);
    const types = categoryTypes(next);
    if (types.length > 0 && !types.includes(type)) setType(types[0]);
  }

  async function run(id: string, action: () => Promise<string | void>) {
    setError('');
    setNotice('');
    setBusy(id);
    try {
      const msg = await action();
      if (typeof msg === 'string' && msg) setNotice(msg);
      await load();
    } catch (err) {
      handleError(err);
    } finally {
      setBusy('');
    }
  }

  async function onCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    setCreating(true);
    try {
      await apiFetch('/api/admin/ai/providers', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          category,
          type,
          baseUrl: baseUrl.trim() || null,
          apiKey: apiKey.trim() || null,
          timeoutMs: Number(timeoutMs) || 30000,
          active: true,
        }),
      });
      setName('');
      setBaseUrl('');
      setApiKey('');
      setTimeoutMs('30000');
      setNotice('Provedor cadastrado. Use "Testar conexão" para validar a credencial e o endpoint.');
      await load();
    } catch (err) {
      handleError(err);
    } finally {
      setCreating(false);
    }
  }

  function toggleActive(provider: AiProvider) {
    const next = !provider.active;
    if (!next && !window.confirm(`Desativar o provedor ${provider.name}? As chamadas passarão a usar o fallback.`)) {
      return;
    }
    void run(provider.id, async () => {
      await apiFetch(`/api/admin/ai/providers/${provider.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: next }),
      });
      return next ? `Provedor ${provider.name} ativado.` : `Provedor ${provider.name} desativado.`;
    });
  }

  function startEdit(provider: AiProvider) {
    setEditId(provider.id);
    setEditForm({
      name: provider.name,
      baseUrl: provider.baseUrl ?? '',
      timeoutMs: String(provider.timeoutMs),
      monthlyTokenLimit: provider.monthlyTokenLimit === null ? '' : String(provider.monthlyTokenLimit),
      monthlyCostLimit: provider.monthlyCostLimit === null ? '' : String(provider.monthlyCostLimit),
      configText: Object.keys(provider.config ?? {}).length > 0 ? JSON.stringify(provider.config) : '',
    });
  }

  async function saveEdit(provider: AiProvider) {
    let config: Record<string, unknown> | undefined;
    if (editForm.configText.trim()) {
      try {
        config = JSON.parse(editForm.configText);
      } catch {
        setError('Configuração deve ser um JSON válido (ex.: {"chatModel":"..."}).');
        return;
      }
    }
    await run(provider.id, async () => {
      await apiFetch(`/api/admin/ai/providers/${provider.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name.trim(),
          baseUrl: editForm.baseUrl.trim() || null,
          timeoutMs: Number(editForm.timeoutMs) || 30000,
          monthlyTokenLimit: editForm.monthlyTokenLimit.trim() === '' ? null : Number(editForm.monthlyTokenLimit),
          monthlyCostLimit: editForm.monthlyCostLimit.trim() === '' ? null : Number(editForm.monthlyCostLimit),
          ...(config !== undefined ? { config } : {}),
        }),
      });
      setEditId('');
      return 'Provedor atualizado.';
    });
  }

  async function saveCredential(provider: AiProvider) {
    await run(provider.id, async () => {
      const res = await apiFetch<{ provider: AiProvider }>(`/api/admin/ai/providers/${provider.id}/credential`, {
        method: 'PUT',
        body: JSON.stringify({ apiKey: credentialValue.trim() }),
      });
      setCredentialId('');
      setCredentialValue('');
      return res.provider.hasKey
        ? `Credencial atualizada (final ${res.provider.apiKeyLast4 ?? '----'}).`
        : 'Credencial removida.';
    });
  }

  async function testProvider(provider: AiProvider) {
    await run(provider.id, async () => {
      const res = await apiFetch<{ ok: boolean; status: string; latencyMs: number; message?: string; sample?: string }>(
        `/api/admin/ai/providers/${provider.id}/test`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      const label = STATUS_LABELS[res.status]?.label ?? res.status;
      return `Teste de ${provider.name}: ${res.ok ? 'OK' : 'falhou'} (${label}) em ${res.latencyMs} ms${res.sample ? ` · resposta: ${res.sample}` : ''}${res.message ? ` · ${res.message}` : ''}`;
    });
  }

  async function discoverModels(provider: AiProvider) {
    await run(provider.id, async () => {
      const res = await apiFetch<{ models: AiModel[] }>(`/api/admin/ai/providers/${provider.id}/discover-models`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setModelsExpanded((prev) => ({ ...prev, [provider.id]: true }));
      return `${res.models.length} modelo(s) sincronizado(s) de ${provider.name}.`;
    });
  }

  async function addModel(provider: AiProvider) {
    const value = modelName.trim();
    if (!value) {
      setError('Informe o nome do modelo.');
      return;
    }
    await run(provider.id, async () => {
      await apiFetch(`/api/admin/ai/providers/${provider.id}/models`, {
        method: 'POST',
        body: JSON.stringify({ name: value, kind: modelKind }),
      });
      setModelName('');
      setModelProviderId('');
      return `Modelo ${value} cadastrado manualmente.`;
    });
  }

  async function removeModel(provider: AiProvider, model: AiModel) {
    await run(provider.id, async () => {
      await apiFetch(`/api/admin/ai/providers/${provider.id}/models/${model.id}`, { method: 'DELETE' });
      return `Modelo ${model.name} removido.`;
    });
  }

  async function deleteProvider(provider: AiProvider) {
    if (!window.confirm(`Excluir o provedor ${provider.name}? Os modelos e referências nas ferramentas serão removidos.`)) {
      return;
    }
    await run(provider.id, async () => {
      await apiFetch(`/api/admin/ai/providers/${provider.id}`, { method: 'DELETE' });
      return `Provedor ${provider.name} excluído.`;
    });
  }

  function updateTool(purpose: string, patch: Partial<ToolConfig>) {
    setToolDrafts((prev) => ({
      ...prev,
      [purpose]: { ...prev[purpose], ...patch },
    }));
  }

  async function saveTool(tool: ToolConfig) {
    const draft = toolDrafts[tool.purpose] ?? tool;
    await run(`tool:${tool.purpose}`, async () => {
      await apiFetch(`/api/admin/ai/tools/${tool.purpose}`, {
        method: 'PUT',
        body: JSON.stringify({
          active: draft.active,
          primaryProviderId: draft.primaryProviderId || null,
          primaryModelId: draft.primaryModelId || null,
          fallbackProviderId: draft.fallbackProviderId || null,
          fallbackModelId: draft.fallbackModelId || null,
        }),
      });
      return `Ferramenta "${tool.label}" atualizada.`;
    });
  }

  const providers = data?.providers ?? [];
  const tools = data?.tools ?? [];

  function modelsFor(providerId: string | null | undefined): AiModel[] {
    if (!providerId) return [];
    return providers.find((p) => p.id === providerId)?.models ?? [];
  }

  function toggleModels(providerId: string) {
    setModelsExpanded((prev) => ({ ...prev, [providerId]: !prev[providerId] }));
  }

  return (
    <div className="stack">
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

      <section className="panel">
        <h2>Novo provedor</h2>
        <p className="hint">
          Cadastre o endpoint e a API Key. A chave é criptografada em repouso (AES-256-GCM) e nunca é
          exibida completa. Provedores desativados não recebem chamadas do chat.
        </p>
        <form className="form form-inline" onSubmit={onCreate} noValidate>
          <label className="field">
            <span>Nome</span>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Ollama local" required />
          </label>
          <label className="field">
            <span>Categoria</span>
            <select value={category} onChange={(e) => changeCategory(e.target.value)}>
              <option value="llm">LLM (chat)</option>
              <option value="embeddings">Embeddings</option>
              <option value="search">Pesquisa externa</option>
            </select>
          </label>
          <label className="field">
            <span>Tipo</span>
            <select value={type} onChange={(e) => setType(e.target.value)}>
              {categoryTypes(category).map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABELS[t] ?? t}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Endpoint (opcional)</span>
            <input type="text" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="Padrão do tipo escolhido" />
          </label>
          <label className="field">
            <span>API Key (opcional no Ollama)</span>
            <input
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Cole aqui a chave"
            />
          </label>
          <label className="field">
            <span>Timeout (ms)</span>
            <input type="number" min={1000} max={300000} value={timeoutMs} onChange={(e) => setTimeoutMs(e.target.value)} />
          </label>
          <button className="btn btn-primary" type="submit" disabled={creating || categoryTypes(category).length === 0}>
            {creating ? 'Cadastrando...' : 'Cadastrar provedor'}
          </button>
        </form>
      </section>

      <section className="panel">
        <h2>Provedores cadastrados</h2>
        {loading ? (
          <p className="hint">Carregando...</p>
        ) : providers.length === 0 ? (
          <p className="hint">Nenhum provedor cadastrado. Sem cadastro, o sistema usa as variáveis de ambiente do servidor.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Provedor</th>
                  <th>Status</th>
                  <th>Credencial</th>
                  <th>Modelos</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {providers.map((provider) => {
                  const status = STATUS_LABELS[provider.status] ?? { label: provider.status, cls: 'badge badge-info' };
                  const editing = editId === provider.id;
                  return (
                    <tr key={provider.id}>
                      <td>
                        {editing ? (
                          <div className="stack">
                            <input className="input-inline" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} aria-label="Nome" />
                            <input className="input-inline" value={editForm.baseUrl} onChange={(e) => setEditForm({ ...editForm, baseUrl: e.target.value })} placeholder="Endpoint" aria-label="Endpoint" />
                            <input className="input-inline" type="number" value={editForm.timeoutMs} onChange={(e) => setEditForm({ ...editForm, timeoutMs: e.target.value })} aria-label="Timeout" />
                            <input className="input-inline" type="number" value={editForm.monthlyTokenLimit} onChange={(e) => setEditForm({ ...editForm, monthlyTokenLimit: e.target.value })} placeholder="Limite mensal de tokens" aria-label="Limite mensal de tokens" />
                            <input className="input-inline" type="number" value={editForm.monthlyCostLimit} onChange={(e) => setEditForm({ ...editForm, monthlyCostLimit: e.target.value })} placeholder="Limite mensal de custo (US$)" aria-label="Limite mensal de custo" />
                            <input className="input-inline" value={editForm.configText} onChange={(e) => setEditForm({ ...editForm, configText: e.target.value })} placeholder='Config JSON (ex.: {"chatModel":"..."})' aria-label="Configuração JSON" />
                            <div className="actions">
                              <button className="btn btn-small btn-primary" type="button" disabled={busy === provider.id} onClick={() => void saveEdit(provider)}>
                                Salvar
                              </button>
                              <button className="btn btn-small btn-ghost" type="button" onClick={() => setEditId('')}>
                                Cancelar
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <strong>{provider.name}</strong>
                            <div className="hint">
                              {CATEGORY_LABELS[provider.category] ?? provider.category} · {TYPE_LABELS[provider.type] ?? provider.type}
                              {provider.baseUrl ? ` · ${provider.baseUrl}` : ''}
                            </div>
                            {provider.lastCheckedAt ? (
                              <div className="hint">
                                Última verificação: {formatDate(provider.lastCheckedAt)}
                                {provider.lastError ? ` · ${provider.lastError}` : ''}
                              </div>
                            ) : null}
                          </>
                        )}
                      </td>
                      <td>
                        <span className={status.cls}>{status.label}</span>
                        {!provider.active ? <span className="badge badge-off">Inativo</span> : null}
                      </td>
                      <td>
                        {provider.hasKey ? (
                          <>
                            <code>••••{provider.apiKeyLast4 ?? '****'}</code>
                            <div className="hint">Atualizada em {formatDate(provider.keyUpdatedAt)}</div>
                          </>
                        ) : (
                          <span className="hint">Sem chave</span>
                        )}
                        {credentialId === provider.id ? (
                          <div className="inline-edit">
                            <input
                              className="input-inline"
                              type="password"
                              autoComplete="off"
                              value={credentialValue}
                              onChange={(e) => setCredentialValue(e.target.value)}
                              placeholder="Nova API Key"
                              aria-label="Nova API Key"
                            />
                            <button className="btn btn-small btn-primary" type="button" disabled={busy === provider.id} onClick={() => void saveCredential(provider)}>
                              Salvar
                            </button>
                            <button className="btn btn-small btn-ghost" type="button" onClick={() => { setCredentialId(''); setCredentialValue(''); }}>
                              Cancelar
                            </button>
                          </div>
                        ) : null}
                      </td>
                      <td>
                        {provider.models.length === 0 ? (
                          <span className="hint">Nenhum modelo</span>
                        ) : (
                          <div className="model-cell">
                            <button
                              type="button"
                              className="btn btn-small btn-ghost"
                              onClick={() => toggleModels(provider.id)}
                              aria-expanded={!!modelsExpanded[provider.id]}
                            >
                              {modelsExpanded[provider.id]
                                ? 'Ocultar modelos'
                                : `Mostrar modelos (${provider.models.length})`}
                            </button>
                            {modelsExpanded[provider.id] ? (
                              <div className="model-list">
                                {provider.models.map((model) => (
                                  <span key={model.id} className="tag">
                                    {model.name} ({model.kind === 'embedding' ? 'embedding' : 'chat'})
                                    {model.manual ? ' · manual' : ''}{' '}
                                    <button type="button" className="btn btn-small btn-ghost" disabled={busy === provider.id} onClick={() => void removeModel(provider, model)} aria-label={`Remover modelo ${model.name}`}>
                                      ×
                                    </button>
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        )}
                        {modelProviderId === provider.id ? (
                          <div className="inline-edit">
                            <input className="input-inline" value={modelName} onChange={(e) => setModelName(e.target.value)} placeholder="Nome do modelo" aria-label="Nome do modelo" />
                            <select value={modelKind} onChange={(e) => setModelKind(e.target.value)} aria-label="Tipo do modelo">
                              <option value="chat">Chat</option>
                              <option value="embedding">Embedding</option>
                            </select>
                            <button className="btn btn-small btn-primary" type="button" disabled={busy === provider.id} onClick={() => void addModel(provider)}>
                              Adicionar
                            </button>
                            <button className="btn btn-small btn-ghost" type="button" onClick={() => setModelProviderId('')}>
                              Cancelar
                            </button>
                          </div>
                        ) : null}
                      </td>
                      <td className="actions">
                        <button className="btn btn-small" type="button" disabled={busy === provider.id} onClick={() => void testProvider(provider)}>
                          Testar conexão
                        </button>
                        {provider.type !== 'tavily' && provider.type !== 'brave' && provider.type !== 'exa' ? (
                          <button className="btn btn-small" type="button" disabled={busy === provider.id} onClick={() => void discoverModels(provider)}>
                            Listar modelos
                          </button>
                        ) : null}
                        <button
                          className="btn btn-small"
                          type="button"
                          onClick={() => {
                            setModelProviderId(provider.id);
                            setModelName('');
                            setModelKind(provider.category === 'embeddings' ? 'embedding' : 'chat');
                          }}
                        >
                          Modelo manual
                        </button>
                        <button className="btn btn-small" type="button" onClick={() => { setCredentialId(provider.id); setCredentialValue(''); }}>
                          {provider.hasKey ? 'Alterar credencial' : 'Definir credencial'}
                        </button>
                        <button className="btn btn-small" type="button" disabled={busy === provider.id} onClick={() => startEdit(provider)}>
                          Editar
                        </button>
                        <button className="btn btn-small btn-ghost" type="button" disabled={busy === provider.id} onClick={() => toggleActive(provider)}>
                          {provider.active ? 'Desativar' : 'Ativar'}
                        </button>
                        <button className="btn btn-small btn-ghost" type="button" disabled={busy === provider.id} onClick={() => void deleteProvider(provider)}>
                          Excluir
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Ferramentas de IA</h2>
        <p className="hint">
          Defina qual provedor/modelo atende cada função do chat e qual é o fallback. As mudanças valem
          imediatamente, sem reiniciar. Extração de links e reranking são embutidos no sistema.
        </p>
        {loading ? (
          <p className="hint">Carregando...</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Ferramenta</th>
                  <th>Principal</th>
                  <th>Fallback</th>
                  <th>Ativa</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {tools.map((tool) => {
                  const draft = toolDrafts[tool.purpose] ?? tool;
                  const isBuiltin = tool.group === 'builtin';
                  const primaryModels = modelsFor(draft.primaryProviderId);
                  const fallbackModels = modelsFor(draft.fallbackProviderId);
                  return (
                    <tr key={tool.purpose}>
                      <td>
                        <strong>{tool.label}</strong>
                        <div className="hint">{tool.description}</div>
                      </td>
                      {isBuiltin ? (
                        <>
                          <td colSpan={2}>
                            <span className="badge badge-info">Embutido no sistema</span>
                          </td>
                        </>
                      ) : (
                        <>
                          <td>
                            <select
                              value={draft.primaryProviderId ?? ''}
                              onChange={(e) => updateTool(tool.purpose, { primaryProviderId: e.target.value || null, primaryModelId: null })}
                              aria-label={`Provedor principal de ${tool.label}`}
                            >
                              <option value="">— Não configurado —</option>
                              {providers
                                .filter((p) =>
                                  tool.group === 'search'
                                    ? p.category === 'search'
                                    : tool.group === 'embeddings'
                                      ? p.category === 'embeddings' || p.category === 'llm'
                                      : p.category === 'llm',
                                )
                                .map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}
                                  </option>
                                ))}
                            </select>
                            <select
                              value={draft.primaryModelId ?? ''}
                              onChange={(e) => updateTool(tool.purpose, { primaryModelId: e.target.value || null })}
                              aria-label={`Modelo principal de ${tool.label}`}
                              disabled={!draft.primaryProviderId}
                            >
                              <option value="">Automático (1º modelo ativo)</option>
                              {primaryModels.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <select
                              value={draft.fallbackProviderId ?? ''}
                              onChange={(e) => updateTool(tool.purpose, { fallbackProviderId: e.target.value || null, fallbackModelId: null })}
                              aria-label={`Provedor alternativo de ${tool.label}`}
                            >
                              <option value="">— Sem fallback próprio —</option>
                              {providers
                                .filter((p) =>
                                  tool.group === 'search'
                                    ? p.category === 'search'
                                    : tool.group === 'embeddings'
                                      ? p.category === 'embeddings' || p.category === 'llm'
                                      : p.category === 'llm',
                                )
                                .map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}
                                  </option>
                                ))}
                            </select>
                            <select
                              value={draft.fallbackModelId ?? ''}
                              onChange={(e) => updateTool(tool.purpose, { fallbackModelId: e.target.value || null })}
                              aria-label={`Modelo alternativo de ${tool.label}`}
                              disabled={!draft.fallbackProviderId}
                            >
                              <option value="">Automático (1º modelo ativo)</option>
                              {fallbackModels.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.name}
                                </option>
                              ))}
                            </select>
                          </td>
                        </>
                      )}
                      <td>
                        <label className="field">
                          <input
                            type="checkbox"
                            checked={draft.active}
                            onChange={(e) => updateTool(tool.purpose, { active: e.target.checked })}
                            aria-label={`Ativar ${tool.label}`}
                          />
                        </label>
                      </td>
                      <td className="actions">
                        <button className="btn btn-small btn-primary" type="button" disabled={busy === `tool:${tool.purpose}`} onClick={() => void saveTool(tool)}>
                          Salvar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Consumo do mês</h2>
        <p className="hint">
          Tokens e custo são registrados somente quando o provedor os informa; não há estimativa
          inventada. Limites mensais bloqueiam novas chamadas e acionam o fallback.
        </p>
        {loading ? (
          <p className="hint">Carregando...</p>
        ) : (data?.usage.summary.length ?? 0) === 0 ? (
          <p className="hint">Nenhum consumo registrado.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Provedor</th>
                  <th>Chamadas</th>
                  <th>Erros</th>
                  <th>Tokens</th>
                  <th>Custo</th>
                  <th>Limites</th>
                </tr>
              </thead>
              <tbody>
                {data?.usage.summary.map((s) => (
                  <tr key={s.providerId}>
                    <td>{s.providerName}</td>
                    <td>{formatNumber(s.calls)}</td>
                    <td>{formatNumber(s.errors)}</td>
                    <td>{formatNumber(s.totalTokens)}</td>
                    <td>{formatCost(s.costUsd)}</td>
                    <td>
                      Tokens: {s.monthlyTokenLimit === null ? 'sem limite' : formatNumber(s.monthlyTokenLimit)}
                      <br />
                      Custo: {s.monthlyCostLimit === null ? 'sem limite' : formatCost(s.monthlyCostLimit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Últimas chamadas</h2>
        {(data?.usage.logs.length ?? 0) === 0 ? (
          <p className="hint">Nenhuma chamada registrada.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Provedor</th>
                  <th>Função</th>
                  <th>Modelo</th>
                  <th>Latência</th>
                  <th>Tokens</th>
                  <th>Situação</th>
                </tr>
              </thead>
              <tbody>
                {data?.usage.logs.slice(0, 25).map((log) => (
                  <tr key={log.id}>
                    <td>{formatDate(log.createdAt)}</td>
                    <td>{log.providerName ?? '-'}</td>
                    <td>{log.purpose}</td>
                    <td>{log.model ?? '-'}</td>
                    <td>{log.latencyMs} ms</td>
                    <td>{formatNumber(log.totalTokens)}</td>
                    <td>
                      <span className={log.ok ? 'badge badge-ok' : 'badge badge-warn'}>{log.ok ? 'OK' : 'Erro'}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Histórico de erros</h2>
        {(data?.errors.length ?? 0) === 0 ? (
          <p className="hint">Nenhum erro registrado.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Provedor</th>
                  <th>Função</th>
                  <th>Erro (sanitizado)</th>
                </tr>
              </thead>
              <tbody>
                {data?.errors.map((log) => (
                  <tr key={log.id}>
                    <td>{formatDate(log.createdAt)}</td>
                    <td>{log.providerName ?? '-'}</td>
                    <td>{log.purpose}</td>
                    <td>{log.error ?? '-'}</td>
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
