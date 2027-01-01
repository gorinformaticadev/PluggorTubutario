'use client';

import { useEffect, useRef, useState } from 'react';
import RobotMascot from './RobotMascot';

type Source = { title: string; url?: string | null; score: number; kind?: string };
type Message = {
  role: 'user' | 'assistant';
  content: string;
  sources?: Source[];
  mode?: string;
  status?: string;
  proposalId?: string;
  attachments?: { name: string; mimeType: string }[];
};
type OrgOption = { id: string; name: string };
type Attachment = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  dataUrl: string;
};
type QueuedMessage = { text: string; attachments: Attachment[] };

export default function ChatSidebar({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [queue, setQueue] = useState<QueuedMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [orgs, setOrgs] = useState<OrgOption[]>([]);
  const [orgId, setOrgId] = useState('');
  const [orgLoadError, setOrgLoadError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/organizations', { credentials: 'include' })
      .then((res) => {
        if (!res.ok) throw new Error(`Falha ao carregar organizações (${res.status}).`);
        return res.json();
      })
      .then((data: any) => {
        if (!Array.isArray(data)) throw new Error('Resposta inválida ao carregar organizações.');
        if (!active) return;
        const normalized: OrgOption[] = data.flatMap((entry: any) => {
          const organization = entry?.org ?? entry;
          return typeof organization?.id === 'string' && typeof organization?.name === 'string'
            ? [{ id: organization.id, name: organization.name }]
            : [];
        });
        setOrgs(normalized);
        setOrgLoadError('');
      })
      .catch((err) => {
        if (active) setOrgLoadError(err instanceof Error ? err.message : 'Falha ao carregar organizações.');
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ block: 'end' });
    }
  }, [open, messages, loading]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose();
      }
    }
    if (open) {
      window.addEventListener('keydown', onKey);
    }
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  function updateAssistant(updater: (msg: Message) => Message) {
    setMessages((m) => {
      const copy = [...m];
      for (let i = copy.length - 1; i >= 0; i--) {
        if (copy[i].role === 'assistant') {
          copy[i] = updater(copy[i]);
          return copy;
        }
      }
      return [...copy, updater({ role: 'assistant', content: '' })];
    });
  }

  async function sendFallback(text: string, conversationAtSend: string | undefined, orgAtSend: string, atts: Attachment[]) {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        message: text,
        conversationId: conversationAtSend,
        ...(conversationAtSend ? {} : orgAtSend ? { orgId: orgAtSend } : {}),
        attachments: atts.map((a) => ({ name: a.name, mimeType: a.mimeType, data: a.dataUrl })),
      }),
    });
    let data: {
      reply?: string;
      conversationId?: string;
      sources?: Source[];
      mode?: string;
      proposalId?: string;
      message?: string | string[];
    } | null = null;
    const contentType = res.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      data = await res.json().catch(() => null);
    } else {
      const raw = await res.text().catch(() => '');
      data = raw ? { message: 'O servidor retornou uma resposta inválida.' } : null;
    }
    if (!res.ok) {
      const rawMessage = data?.message;
      const message = Array.isArray(rawMessage)
        ? rawMessage.join(' ')
        : rawMessage || `Erro ao consultar o chat (${res.status}).`;
      updateAssistant(() => ({ role: 'assistant', content: message }));
      return;
    }
    if (data?.conversationId) setConversationId(data.conversationId);
    updateAssistant(() => ({
      role: 'assistant',
      content: data?.reply || 'Sem resposta do modelo.',
      sources: data?.sources,
      mode: data?.mode,
      proposalId: data?.proposalId,
    }));
  }

  async function sendNow(text: string, atts: Attachment[]) {
    const trimmed = text.trim();
    if (!trimmed && atts.length === 0) return;
    const conversationAtSend = conversationId;
    const orgAtSend = orgId;
    setMessages((m) => [
      ...m,
      { role: 'user', content: trimmed, attachments: atts.map((a) => ({ name: a.name, mimeType: a.mimeType })) },
      { role: 'assistant', content: '' },
    ]);
    setLoading(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        signal: controller.signal,
        body: JSON.stringify({
          message: trimmed,
          conversationId: conversationAtSend,
          ...(conversationAtSend ? {} : orgAtSend ? { orgId: orgAtSend } : {}),
          attachments: atts.map((a) => ({ name: a.name, mimeType: a.mimeType, data: a.dataUrl })),
        }),
      });
      const contentType = res.headers.get('content-type') ?? '';
      if (!res.ok || !contentType.includes('text/event-stream') || !res.body) {
        if (res.ok) await sendFallback(trimmed, conversationAtSend, orgAtSend, atts);
        else updateAssistant(() => ({ role: 'assistant', content: `Falha ao consultar o chat (${res.status}).` }));
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let eventError = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sep: number;
        while ((sep = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          const dataLine = block
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trim())
            .join('');
          if (!dataLine) continue;
          let payload: any;
          try {
            payload = JSON.parse(dataLine);
          } catch {
            continue;
          }
          if (payload.event === 'meta' && payload.conversationId) {
            setConversationId(payload.conversationId);
          } else if (payload.event === 'status' && typeof payload.message === 'string') {
            updateAssistant((msg) => ({ ...msg, status: payload.message }));
          } else if (payload.event === 'token' && typeof payload.token === 'string') {
            updateAssistant((msg) => ({ ...msg, status: undefined, content: msg.content + payload.token }));
          } else if (payload.event === 'done') {
            if (payload.conversationId) setConversationId(payload.conversationId);
            updateAssistant((msg) => ({
              ...msg,
              content: payload.reply || msg.content || 'Sem resposta do modelo.',
              sources: payload.sources,
              mode: payload.mode,
              status: undefined,
              proposalId: payload.proposalId,
            }));
          } else if (payload.event === 'error') {
            eventError = payload.message || 'Falha ao processar a resposta.';
            updateAssistant((msg) => ({ ...msg, status: undefined, content: msg.content || eventError }));
          }
        }
      }
      if (eventError) {
        updateAssistant((msg) => ({ ...msg, status: undefined, content: msg.content || eventError }));
      } else {
        updateAssistant((msg) => ({ ...msg, status: undefined, content: msg.content || 'Sem resposta do modelo.' }));
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        updateAssistant((msg) => ({
          ...msg,
          content: msg.content ? `${msg.content}\n\n[interrompido]` : '[interrompido]',
          status: undefined,
        }));
      } else {
        updateAssistant((msg) => ({
          ...msg,
          status: undefined,
          content: msg.content || 'Erro de comunicação com o servidor.',
        }));
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  }

  // Auto-send next queued message when current finishes.
  useEffect(() => {
    if (!loading && queue.length > 0) {
      const next = queue[0];
      setQueue((q) => q.slice(1));
      void sendNow(next.text, next.attachments);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, queue]);

  function newConversation() {
    setMessages([]);
    setConversationId(undefined);
    setInput('');
    setAttachments([]);
    setQueue([]);
    setLoading(false);
    abortRef.current?.abort();
  }

  function changeOrg(nextOrgId: string) {
    if (loading) return;
    setOrgId(nextOrgId);
    setMessages([]);
    setConversationId(undefined);
    setInput('');
    setAttachments([]);
    setQueue([]);
  }

  function handleSend() {
    const text = input;
    const atts = attachments;
    if (!text.trim() && atts.length === 0) return;
    if (loading) {
      setQueue((q) => [...q, { text: text.trim(), attachments: atts }]);
      setInput('');
      setAttachments([]);
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
      return;
    }
    setInput('');
    setAttachments([]);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    void sendNow(text.trim(), atts);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  function handleFiles(files: FileList | null) {
    if (!files) return;
    const list = Array.from(files);
    const next: Attachment[] = [];
    for (const file of list) {
      if (file.size > 8 * 1024 * 1024) {
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        setAttachments((prev) => [
          ...prev,
          { id: `${file.name}-${Date.now()}-${Math.random()}`, name: file.name, mimeType: file.type || 'application/octet-stream', size: file.size, dataUrl },
        ]);
      };
      reader.readAsDataURL(file);
    }
    void next;
  }

  function removeAttachment(id: string) {
    setAttachments((a) => a.filter((x) => x.id !== id));
  }

  function removeFromQueue(index: number) {
    setQueue((q) => q.filter((_, i) => i !== index));
  }

  function stop() {
    abortRef.current?.abort();
  }

  // Auto-resize textarea.
  useEffect(() => {
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
    }
  }, [input]);

  return (
    <>
      <div
        className={`chat-backdrop${open ? ' open' : ''}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`chat-drawer${open ? ' open' : ''}`}
        aria-label="Chat TributAI"
        aria-hidden={!open}
      >
        <header className="chat-drawer-header">
          <div className="chat-drawer-heading">
            <RobotMascot className="chat-header-robot" />
            <div>
              <div className="chat-drawer-title">
                Chat <span>IA</span>
              </div>
              <div className="chat-drawer-sub">Assistente tributário</div>
            </div>
          </div>
          <div className="chat-drawer-actions">
            {messages.length > 0 ? (
              <button
                type="button"
                className="btn btn-small btn-ghost"
                onClick={newConversation}
                disabled={loading}
              >
                Nova conversa
              </button>
            ) : null}
            <button
              type="button"
              className="chat-close"
              onClick={onClose}
              aria-label="Fechar chat"
            >
              ×
            </button>
          </div>
        </header>

        {orgLoadError ? <div role="alert" className="chat-sources" style={{ padding: '8px 16px' }}>{orgLoadError}</div> : null}
        {orgs.length > 0 ? (
          <div style={{ padding: '8px 16px' }}>
            <select
              value={orgId}
              onChange={(e) => changeOrg(e.target.value)}
              disabled={loading}
              aria-label="Organização do chat"
              style={{ width: '100%' }}
            >
              <option value="">Sem organização (documentos globais)</option>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="chat-drawer-body">
          {messages.length === 0 && !loading ? (
            <div className="chat-empty">
              <div className="chat-empty-icon">✦</div>
              <strong>Como posso ajudar?</strong>
              <p>
                Faça perguntas sobre tributação e sistemas de gestão. O assistente consulta a base
                de conhecimento; quando necessário, pesquisa na internet e indica as fontes. Use
                Shift+Enter para quebrar linha. Anexe imagens ou documentos para análise.
              </p>
            </div>
          ) : null}
          {messages.map((m, i) => (
            <div key={i} className={`chat-row ${m.role}`}>
              <div className={`chat-bubble ${m.role}`}>
                {m.role === 'assistant' && m.status ? <div className="chat-sources">{m.status}</div> : null}
                {m.role === 'assistant' && m.mode && m.mode !== 'base' && m.content ? (
                  <div className="chat-sources" style={{ marginTop: 0, marginBottom: 6 }}>
                    <span>
                      {m.mode === 'web'
                        ? 'Pesquisa na web'
                        : m.mode === 'hybrid'
                          ? 'Base interna e fontes externas'
                        : m.mode === 'general'
                          ? 'Resposta geral (sem documento na base)'
                          : m.mode === 'clarify'
                            ? 'Precisa de mais contexto'
                            : ''}
                    </span>
                  </div>
                ) : null}
                {m.attachments && m.attachments.length > 0 ? (
                  <div className="chat-sources" style={{ marginTop: 0, marginBottom: 6 }}>
                    <span>Anexos: {m.attachments.map((a) => a.name).join(', ')}</span>
                  </div>
                ) : null}
                <div className="chat-text">{m.content}</div>
                {m.sources && m.sources.length > 0 ? (
                  <div className="chat-sources">
                    <span>Fontes:</span>
                    <ul>
                      {m.sources.map((s, j) => (
                        <li key={j}>
                          {s.url ? (
                            <a href={s.url} target="_blank" rel="noopener noreferrer">
                              {s.title}
                            </a>
                          ) : (
                            s.title
                          )}{' '}
                          {s.kind === 'web' ? <span className="chat-source-score">web</span> : null}{' '}
                          <span className="chat-source-score">relevância da busca: {Math.round(s.score * 100)}%</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {m.role === 'assistant' && m.proposalId && m.content ? (
                  <div className="chat-sources">
                    <span>Proposta de conhecimento enviada para revisão do administrador.</span>
                  </div>
                ) : null}
              </div>
            </div>
          ))}
          {loading ? (
            <div className="chat-row assistant">
              <div className="chat-bubble assistant chat-typing">
                <span />
                <span />
                <span />
              </div>
            </div>
          ) : null}
          <div ref={endRef} />
        </div>

        {queue.length > 0 ? (
          <div style={{ padding: '8px 16px', borderTop: '1px solid var(--border)', background: 'rgba(255,255,255,0.5)' }}>
            <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 4 }}>Na fila ({queue.length}):</div>
            {queue.map((q, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 2 }}>
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {q.text || (q.attachments.length ? `[${q.attachments.length} anexo(s)]` : '')}
                </span>
                <button type="button" className="btn btn-small btn-ghost" onClick={() => removeFromQueue(i)} style={{ padding: '2px 6px' }}>
                  ×
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {attachments.length > 0 ? (
          <div style={{ padding: '8px 16px', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {attachments.map((a) => (
              <span key={a.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 8px', borderRadius: 999, background: 'rgba(79,70,229,0.1)', fontSize: 12 }}>
                {a.name}
                <button type="button" onClick={() => removeAttachment(a.id)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, lineHeight: 1 }}>×</button>
              </span>
            ))}
          </div>
        ) : null}

        <form
          className="chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="btn btn-small btn-ghost"
            onClick={() => fileInputRef.current?.click()}
            disabled={loading}
            aria-label="Anexar arquivo"
            title="Anexar imagem ou documento"
          >
            📎
          </button>
          <textarea
            ref={textareaRef}
            className="chat-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Pergunte sobre tributação... (Enter envia, Shift+Enter quebra linha)"
            disabled={loading}
            aria-label="Mensagem"
            rows={1}
            style={{ resize: 'none', minHeight: 40, maxHeight: 140 }}
          />
          {loading ? (
            <button
              type="button"
              className="btn btn-primary btn-send"
              onClick={stop}
            >
              Parar
            </button>
          ) : (
            <button
              type="submit"
              className="btn btn-primary btn-send"
              disabled={!input.trim() && attachments.length === 0}
            >
              Enviar
            </button>
          )}
        </form>
      </aside>
    </>
  );
}
