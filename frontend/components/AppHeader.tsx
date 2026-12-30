'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { AuthUser } from '@/lib/api';
import LogoutButton from './LogoutButton';

export default function AppHeader({
  user,
  onOpenChat,
  chatOpen,
}: {
  user: AuthUser;
  onOpenChat?: () => void;
  chatOpen?: boolean;
}) {
  const pathname = usePathname();
  const isAdmin = user.role === 'SUPER_ADMIN';
  const linkClass = (href: string) => `nav-link${pathname === href ? ' active' : ''}`;

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/" className="topbar-brand">
          Tribut<span>AI</span>
        </Link>
        <nav className="topbar-nav">
          <Link className={linkClass('/')} href="/">
            Início
          </Link>
          <Link className={linkClass('/documentos')} href="/documentos">
            Conhecimento
          </Link>
          <Link className={linkClass('/memoria')} href="/memoria">
            Memória
          </Link>
          <Link className={linkClass('/atualizacoes')} href="/atualizacoes">
            Atualizações
          </Link>
          <Link className={linkClass('/governanca')} href="/governanca">
            Governança
          </Link>
          <Link className={linkClass('/auditoria')} href="/auditoria">
            Auditoria
          </Link>
          {isAdmin ? (
            <Link className={linkClass('/usuarios')} href="/usuarios">
              Usuários
            </Link>
          ) : null}
          {isAdmin ? (
            <Link className={linkClass('/ia')} href="/ia">
              IA
            </Link>
          ) : null}
          {isAdmin ? (
            <Link className={linkClass('/backup')} href="/backup">
              Backup
            </Link>
          ) : null}
          <Link className={linkClass('/trocar-senha')} href="/trocar-senha">
            Alterar senha
          </Link>
          <Link className={linkClass('/termos')} href="/termos">
            Termos
          </Link>
        </nav>
        <div className="topbar-actions">
          <span className="user-chip">
            <span className="user-dot" />
            {user.phone} · {isAdmin ? 'Administrador' : 'Usuário'}
          </span>
          {onOpenChat ? (
            <button
              type="button"
              className={`btn btn-small btn-chat${chatOpen ? ' active' : ''}`}
              onClick={onOpenChat}
            >
              Chat IA
            </button>
          ) : null}
          <LogoutButton />
        </div>
      </div>
    </header>
  );
}
