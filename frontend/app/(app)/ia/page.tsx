import { redirect } from 'next/navigation';
import AiIntegrationsManager from '@/components/AiIntegrationsManager';
import AssistantProfilesManager from '@/components/AssistantProfilesManager';
import { getMe } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function AiIntegrationsPage() {
  const me = await getMe();
  if (!me) {
    redirect('/login');
  }
  if (me.mustChangePassword) {
    redirect('/trocar-senha');
  }
  if (me.role !== 'SUPER_ADMIN') {
    redirect('/');
  }

  return (
    <main className="content content-wide">
      <div className="page-head">
        <span className="eyebrow">Administração</span>
        <h1 className="title">Provedores e Integrações de IA</h1>
        <p className="subtitle">
          Cadastre provedores de LLM, embeddings e pesquisa externa, teste a conexão, gerencie modelos,
          defina o provedor de cada ferramenta do chat e acompanhe consumo, limites e erros.
        </p>
      </div>
      <AiIntegrationsManager />
      <AssistantProfilesManager />
    </main>
  );
}
