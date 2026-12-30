'use client';

import { useState } from 'react';
import AiIntegrationsManager from './AiIntegrationsManager';
import AssistantProfilesManager from './AssistantProfilesManager';

type TabKey = 'providers' | 'prompts';

const TABS: { key: TabKey; label: string; hint: string }[] = [
  { key: 'providers', label: 'Provedores', hint: 'Integrações, modelos, ferramentas e consumo' },
  { key: 'prompts', label: 'Prompts', hint: 'Personalidade e perfis do assistente' },
];

export default function AiWorkspaceTabs() {
  const [tab, setTab] = useState<TabKey>('providers');

  return (
    <div className="ai-workspace">
      <div className="tabs" role="tablist" aria-label="Seções de IA">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            className={`tab${tab === item.key ? ' tab-active' : ''}`}
            onClick={() => setTab(item.key)}
          >
            <span className="tab-label">{item.label}</span>
            <span className="tab-hint">{item.hint}</span>
          </button>
        ))}
      </div>
      <div className="tab-panel" role="tabpanel">
        {tab === 'providers' ? <AiIntegrationsManager /> : <AssistantProfilesManager />}
      </div>
    </div>
  );
}