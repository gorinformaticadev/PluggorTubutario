import { redirect } from 'next/navigation';
import GovernanceManager from '@/components/GovernanceManager';
import { getMe } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function GovernancePage() {
  const me = await getMe();
  if (!me) redirect('/login');
  if (me.mustChangePassword) redirect('/trocar-senha');

  return (
    <main className="content content-wide">
      <div className="page-head">
        <span className="eyebrow">Governança</span>
        <h1 className="title">Conhecimento compartilhado</h1>
        <p className="subtitle">
          Crie rascunhos, submeta para revisão, aprove, rejeite, publique e arquive conteúdos com
          rastreabilidade e revisão independente.
        </p>
      </div>
      <GovernanceManager isGlobalAdmin={me.role === 'SUPER_ADMIN'} currentUserId={me.id} />
    </main>
  );
}
