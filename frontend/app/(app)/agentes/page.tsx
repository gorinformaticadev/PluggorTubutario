import { redirect } from 'next/navigation';
import { getMe } from '@/lib/api';
import AgentsManager from '@/components/AgentsManager';

export const dynamic = 'force-dynamic';

export default async function AgentsPage() {
  const me = await getMe();
  if (!me) redirect('/login');
  if (me.mustChangePassword) redirect('/trocar-senha');

  return (
    <main className="content content-wide">
      <div className="page-head">
        <span className="eyebrow">PlugorAi</span>
        <h1 className="title">Agentes inteligentes</h1>
        <p className="subtitle">
          Converse com agentes autorizados e administre concessões, fontes de conhecimento e
          credenciais de aplicações no escopo da organização.
        </p>
      </div>
      <AgentsManager isPlatformAdmin={me.role === 'SUPER_ADMIN'} />
    </main>
  );
}
