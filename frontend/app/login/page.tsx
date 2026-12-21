import { redirect } from 'next/navigation';
import LoginForm from '@/components/LoginForm';
import { getMe } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const me = await getMe();
  if (me) {
    redirect(me.mustChangePassword ? '/trocar-senha' : '/');
  }

  return (
    <main className="page">
      <section className="card auth-card">
        <h1 className="brand">
          Tribut<span>AI</span>
        </h1>
        <p className="subtitle">Acesso restrito. Informe seu telefone e sua senha para entrar.</p>
        <LoginForm />
        <p className="note">
          Não há cadastro público. Novos usuários são criados pelo administrador do sistema.
        </p>
      </section>
    </main>
  );
}
