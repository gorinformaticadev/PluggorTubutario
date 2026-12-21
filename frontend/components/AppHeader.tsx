import Link from 'next/link';
import type { AuthUser } from '@/lib/api';
import LogoutButton from './LogoutButton';

export default function AppHeader({ user }: { user: AuthUser }) {
  const isAdmin = user.role === 'SUPER_ADMIN';
  return (
    <header className="topbar">
      <div className="topbar-brand">
        Tribut<span>AI</span>
      </div>
      <nav className="topbar-nav">
        <Link href="/">Início</Link>
        <Link href="/chat">Chat</Link>
        <Link href="/documentos">Conhecimento</Link>
        <Link href="/atualizacoes">Atualizações</Link>
        {isAdmin ? <Link href="/usuarios">Usuários</Link> : null}
        {isAdmin ? <Link href="/backup">Backup</Link> : null}
        <Link href="/trocar-senha">Alterar senha</Link>
        <span className="user-chip">
          {user.phone} · {isAdmin ? 'Administrador' : 'Usuário'}
        </span>
        <LogoutButton />
      </nav>
    </header>
  );
}
