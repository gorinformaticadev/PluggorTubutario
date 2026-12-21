import { redirect } from 'next/navigation';
import AppHeader from '@/components/AppHeader';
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
    <div className="shell">
      <AppHeader user={me} />
      <main className="content content-wide">
        <h1 className="title">Usuários</h1>
        <p className="subtitle">
          Crie usuários, desbloqueie contas, redefina senhas e ative ou desative acessos.
        </p>
        <UsersManager currentUserId={me.id} />
      </main>
    </div>
  );
}
