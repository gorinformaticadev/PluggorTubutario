'use client';

import { useState } from 'react';
import type { AuthUser } from '@/lib/api';
import AppHeader from './AppHeader';
import ChatSidebar from './ChatSidebar';
import RobotMascot from './RobotMascot';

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
        <div className="chat-teaser">
          <button
            type="button"
            className="chat-bubble-hint"
            onClick={() => setChatOpen(true)}
          >
            Qual a sua dúvida?
          </button>
          <button
            type="button"
            className="chat-fab"
            onClick={() => setChatOpen(true)}
            aria-label="Abrir chat TributAI"
          >
            <RobotMascot className="robot-icon" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
