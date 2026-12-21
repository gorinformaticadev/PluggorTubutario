'use client';
import { useState } from 'react';

type Source = { title: string; score: number };
type Message = { role: 'user' | 'assistant'; content: string; sources?: Source[] };

export default function ChatPage() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  async function send() {
    const text = input.trim();
    if (!text || loading) return;
    setMessages((m) => [...m, { role: 'user', content: text }]);
    setInput('');
    setLoading(true);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text }),
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) {
        setMessages((m) => [...m, { role: 'assistant', content: data?.message ?? 'Erro.' }]);
      } else {
        setMessages((m) => [...m, { role: 'assistant', content: data.reply, sources: data.sources }]);
      }
    } catch {
      setMessages((m) => [...m, { role: 'assistant', content: 'Erro de comunicação.' }]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main style={{ maxWidth: 720, margin: '2rem auto', padding: '0 1rem' }}>
      <h1>Chat TributAI</h1>
      <div style={{ border: '1px solid #ccc', borderRadius: 8, padding: 12, minHeight: 300, marginBottom: 12 }}>
        {messages.map((m, i) => (
          <div key={i} style={{ marginBottom: 12, textAlign: m.role === 'user' ? 'right' : 'left' }}>
            <div style={{ display: 'inline-block', maxWidth: '80%', background: m.role === 'user' ? '#e0f0ff' : '#f2f2f2', padding: '8px 12px', borderRadius: 8, textAlign: 'left' }}>
              {m.content}
              {m.sources && m.sources.length > 0 && (
                <div style={{ fontSize: 12, color: '#555', marginTop: 6 }}>
                  Fontes: {m.sources.map((s) => `${s.title} (${s.score})`).join(', ')}
                </div>
              )}
            </div>
          </div>
        ))}
        {loading && <div>...</div>}
      </div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') send(); }}
          placeholder="Pergunte sobre tributação..."
          style={{ flex: 1, padding: 8 }}
        />
        <button onClick={send} disabled={loading}>Enviar</button>
      </div>
    </main>
  );
}
