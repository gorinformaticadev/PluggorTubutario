import { redirect } from 'next/navigation';
import AppHeader from '@/components/AppHeader';
import ChangePasswordForm from '@/components/ChangePasswordForm';
import { getMe } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function ChangePasswordPage() {
  const me = await getMe();
  if (!me) {
    redirect('/login');
  }

  return (
    <div className="shell">
      <AppHeader user={me} />
      <main className="content">
        <section className="card">
          <h1 className="title">{me.mustChangePassword ? 'Primeiro acesso' : 'Alterar senha'}</h1>
          <p className="subtitle">
            {me.mustChangePassword
              ? 'Sua conta usa uma senha temporária. Defina uma senha pessoal para continuar.'
              : 'Informe sua senha atual e defina uma nova senha.'}
          </p>
          <ChangePasswordForm forced={me.mustChangePassword} />
        </section>
      </main>
    </div>
  );
}
