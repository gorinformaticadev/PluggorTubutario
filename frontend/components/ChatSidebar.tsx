'use client';

import { useEffect, useRef, useState } from 'react';
import RobotMascot from './RobotMascot';

type Source = { title: string; url?: string | null; score: number };
type Message = { role: 'user' | 'assistant'; content: string; sources?: Source[] };
type OrgOption = { id: string; name: string };

export default function ChatSidebar({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [orgs, setOrgs] = useState<OrgOption[]>([]);
  const [orgId, setOrgId] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/organizations', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : []))
      .then((data: any) => {
        if (!active || !Array.isArray(data)) return;
        const normalized: OrgOption[] = data.map((entry: any) =>
          entry?.org ? { id: entry.org.id, name: entry.org.name } : { id: entry.id, name: entry.name },
        );
        setOrgs(normalized);
      })
      .catch(() => undefined);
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

  async function send() {
    const text = input.trim();
    if (!text || loading) {
      return;
    }
    setMessages((m) => [...m, { role: 'user', content: text }]);
    setInput('');
    setLoading(true);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ message: text, conversationId, ...(conversationId ? {} : orgId ? { orgId } : {}) }),
      });

      let data: {
        reply?: string;
        conversationId?: string;
        sources?: Source[];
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
        setMessages((m) => [...m, { role: 'assistant', content: message }]);
        return;
      }

      if (data?.conversationId) {
        setConversationId(data.conversationId);
      }
      setMessages((m) => [
        ...m,
        {
          role: 'assistant',
          content: data?.reply || 'Sem resposta do modelo.',
          sources: data?.sources,
        },
      ]);
    } catch {
      setMessages((m) => [
        ...m,
        { role: 'assistant', content: 'Erro de comunicação com o servidor.' },
      ]);
    } finally {
      setLoading(false);
    }
  }

  function newConversation() {
    setMessages([]);
    setConversationId(undefined);
    setInput('');
    setLoading(false);
  }

  function changeOrg(nextOrgId: string) {
    if (loading) return;
    setOrgId(nextOrgId);
    // Trocar a organização inicia uma nova conversa: não mantém contexto da organização anterior.
    setMessages([]);
    setConversationId(undefined);
    setInput('');
  }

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
                Faça perguntas sobre tributação e sistemas de gestão. As respostas usam a base de
                conhecimento cadastrada.
              </p>
            </div>
          ) : null}
          {messages.map((m, i) => (
            <div key={i} className={`chat-row ${m.role}`}>
              <div className={`chat-bubble ${m.role}`}>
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
                          <span className="chat-source-score">{Math.round(s.score * 100)}%</span>
                        </li>
                      ))}
                    </ul>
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

        <form
          className="chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <input
            className="chat-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Pergunte sobre tributação..."
            disabled={loading}
            aria-label="Mensagem"
          />
          <button
            type="submit"
            className="btn btn-primary btn-send"
            disabled={loading || !input.trim()}
          >
            {loading ? '...' : 'Enviar'}
          </button>
        </form>
      </aside>
    </>
  );
}
