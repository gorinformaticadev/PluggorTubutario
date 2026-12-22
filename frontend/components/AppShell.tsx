'use client';

import { useState } from 'react';
import type { AuthUser } from '@/lib/api';
import AppHeader from './AppHeader';
import ChatSidebar from './ChatSidebar';

export default function AppShell({
  user,
  children,
}: {
  user: AuthUser;
  children: React.ReactNode;
}) {
  const [chatOpen, setChatOpen] = useState(false);

  return (
    <div className="shell">
      <AppHeader user={user} onOpenChat={() => setChatOpen(true)} chatOpen={chatOpen} />
      {children}
      <ChatSidebar open={chatOpen} onClose={() => setChatOpen(false)} />
      {!chatOpen ? (
        <button
          type="button"
          className="chat-fab"
          onClick={() => setChatOpen(true)}
          aria-label="Abrir chat TributAI"
        >
          <span className="chat-fab-dot" />
          Chat IA
        </button>
      ) : null}
    </div>
  );
}
