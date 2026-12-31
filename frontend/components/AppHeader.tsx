'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { AuthUser } from '@/lib/api';
import LogoutButton from './LogoutButton';

type NavItem = { href: string; label: string };

type NavGroup = { key: string; label: string; items: NavItem[] };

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

  const groups: NavGroup[] = [
    {
      key: 'knowledge',
      label: 'Conhecimento',
      items: [
        { href: '/documentos', label: 'Conhecimento' },
        { href: '/memoria', label: 'Memória' },
        { href: '/agentes', label: 'Agentes PlugorAi' },
      ],
    },
    {
      key: 'operations',
      label: 'Operações',
      items: [
        { href: '/atualizacoes', label: 'Atualizações' },
        { href: '/governanca', label: 'Governança' },
        { href: '/auditoria', label: 'Auditoria' },
      ],
    },
  ];

  if (isAdmin) {
    groups.push({
      key: 'admin',
      label: 'Administração',
      items: [
        { href: '/usuarios', label: 'Usuários' },
        { href: '/ia', label: 'IA' },
        { href: '/backup', label: 'Backup' },
      ],
    });
  }

  groups.push({
    key: 'account',
    label: 'Conta',
    items: [
      { href: '/trocar-senha', label: 'Alterar senha' },
      { href: '/termos', label: 'Termos' },
    ],
  });

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/" className="topbar-brand">
          Tribut<span>AI</span>
        </Link>
        <nav className="topbar-nav" aria-label="Navegação principal">
          <Link className={linkClass('/')} href="/">
            Início
          </Link>
          {groups.map((group) => (
            <NavGroupDropdown
              key={group.key}
              group={group}
              pathname={pathname}
              linkClass={linkClass}
            />
          ))}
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

function NavGroupDropdown({
  group,
  pathname,
  linkClass,
}: {
  group: NavGroup;
  pathname: string;
  linkClass: (href: string) => string;
}) {
  const isActive = group.items.some((item) => item.href === pathname);
  const [open, setOpen] = useState(isActive);
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (isActive) setOpen(true);
  }, [isActive, pathname]);

  useEffect(() => {
    if (!open) return;
    const handler = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <details
      ref={ref}
      className={`nav-group${isActive ? ' nav-group-active' : ''}`}
      open={open}
      onToggle={(event) => setOpen((event.target as HTMLDetailsElement).open)}
    >
      <summary
        className="nav-group-summary"
        onClick={(event) => {
          event.preventDefault();
          setOpen((value) => !value);
        }}
      >
        {group.label}
        <span className="nav-group-caret" aria-hidden="true">
          ▾
        </span>
      </summary>
      <div className="nav-group-menu" role="menu">
        {group.items.map((item) => (
          <Link
            key={item.href}
            className={linkClass(item.href)}
            href={item.href}
            role="menuitem"
            onClick={() => setOpen(false)}
          >
            {item.label}
          </Link>
        ))}
      </div>
    </details>
  );
}