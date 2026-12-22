import { redirect } from 'next/navigation';
import UsersManager from '@/components/UsersManager';
import { getMe } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function UsersPage() {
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
        <h1 className="title">Usuários</h1>
        <p className="subtitle">
          Crie usuários, altere telefones, desbloqueie contas, redefina senhas e ative ou desative
          acessos.
        </p>
      </div>
      <UsersManager currentUserId={me.id} />
    </main>
  );
}
