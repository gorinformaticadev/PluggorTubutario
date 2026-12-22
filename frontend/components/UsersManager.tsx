'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/client';

interface AdminUser {
  id: string;
  phone: string;
  role: 'SUPER_ADMIN' | 'USER' | string;
  active: boolean;
  mustChangePassword: boolean;
  failedLoginAttempts: number;
  lockedUntil: string | null;
  createdAt: string;
  updatedAt: string;
}

interface TempCredential {
  phone: string;
  password: string;
  reason: string;
}

function formatDate(value: string | null): string {
  if (!value) {
    return '-';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString('pt-BR');
}

function isLocked(user: AdminUser): boolean {
  return Boolean(user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now());
}

export default function UsersManager({ currentUserId }: { currentUserId: string }) {
  const router = useRouter();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState('USER');
  const [password, setPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [temp, setTemp] = useState<TempCredential | null>(null);
  const [editingPhoneId, setEditingPhoneId] = useState('');
  const [editPhone, setEditPhone] = useState('');

  const handleError = useCallback(
    (err: unknown) => {
      const message = err instanceof Error ? err.message : 'Erro inesperado.';
      if (message.toLowerCase().includes('não autenticado') || message.toLowerCase().includes('sessão')) {
        router.replace('/login');
        router.refresh();
        return;
      }
      setError(message);
    },
    [router],
  );

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ users: AdminUser[] }>('/api/admin/users');
      setUsers(data.users);
      setError('');
    } catch (err) {
      handleError(err);
    } finally {
      setLoading(false);
    }
  }, [handleError]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setTemp(null);
    setCreating(true);
    try {
      const body: Record<string, string> = { phone, role };
      if (password.trim()) {
        body.password = password.trim();
      }
      const data = await apiFetch<{ user: AdminUser; temporaryPassword: string | null }>(
        '/api/admin/users',
        { method: 'POST', body: JSON.stringify(body) },
      );
      if (data.temporaryPassword) {
        setTemp({
          phone: data.user.phone,
          password: data.temporaryPassword,
          reason: 'Senha temporária criada',
        });
      }
      setPhone('');
      setRole('USER');
      setPassword('');
      await load();
    } catch (err) {
      handleError(err);
    } finally {
      setCreating(false);
    }
  }

  async function runAction(id: string, action: () => Promise<void>) {
    setError('');
    setBusyId(id);
    try {
      await action();
      await load();
    } catch (err) {
      handleError(err);
    } finally {
      setBusyId('');
    }
  }

  function toggleActive(user: AdminUser) {
    const next = !user.active;
    if (!next && !window.confirm(`Desativar o usuário ${user.phone}? As sessões serão encerradas.`)) {
      return;
    }
    void runAction(user.id, async () => {
      await apiFetch(`/api/admin/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: next }),
      });
    });
  }

  function resetPassword(user: AdminUser) {
    if (!window.confirm(`Gerar nova senha temporária para ${user.phone}? As sessões atuais serão encerradas.`)) {
      return;
    }
    void runAction(user.id, async () => {
      const data = await apiFetch<{ temporaryPassword: string }>(
        `/api/admin/users/${user.id}/reset-password`,
        { method: 'POST' },
      );
      setTemp({
        phone: user.phone,
        password: data.temporaryPassword,
        reason: 'Senha redefinida',
      });
    });
  }

  function unlock(user: AdminUser) {
    void runAction(user.id, async () => {
      await apiFetch(`/api/admin/users/${user.id}/unlock`, { method: 'POST' });
    });
  }

  function startEditPhone(user: AdminUser) {
    setError('');
    setEditingPhoneId(user.id);
    setEditPhone(user.phone);
  }

  function cancelEditPhone() {
    setEditingPhoneId('');
    setEditPhone('');
  }

  async function savePhone(user: AdminUser) {
    const value = editPhone.trim();
    if (!value) {
      setError('Informe o telefone.');
      return;
    }
    setError('');
    setBusyId(user.id);
    try {
      await apiFetch(`/api/admin/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ phone: value }),
      });
      setEditingPhoneId('');
      setEditPhone('');
      await load();
      router.refresh();
    } catch (err) {
      handleError(err);
    } finally {
      setBusyId('');
    }
  }

  return (
    <div className="stack">
      {temp ? (
        <div className="alert alert-warn" role="status">
          <strong>{temp.reason}.</strong> Telefone: <code>{temp.phone}</code> · Senha temporária:{' '}
          <code>{temp.password}</code>. Entregue ao usuário com segurança; será exigida a troca no
          primeiro acesso e ela não será exibida novamente.
        </div>
      ) : null}
      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}

      <section className="panel">
        <h2>Novo usuário</h2>
        <p className="hint">
          Não há cadastro público. Crie a conta aqui; o usuário deve trocar a senha no primeiro
          acesso. O telefone de usuários existentes pode ser alterado na lista abaixo.
        </p>
        <form className="form form-inline" onSubmit={onCreate} noValidate>
          <label className="field">
            <span>Telefone</span>
            <input
              type="tel"
              inputMode="numeric"
              placeholder="5511999999999"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              required
            />
          </label>
          <label className="field">
            <span>Perfil</span>
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="USER">Usuário</option>
              <option value="SUPER_ADMIN">Administrador</option>
            </select>
          </label>
          <label className="field">
            <span>Senha temporária (opcional)</span>
            <input
              type="text"
              autoComplete="off"
              placeholder="Deixe vazio para gerar"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <button className="btn btn-primary" type="submit" disabled={creating}>
            {creating ? 'Criando...' : 'Criar usuário'}
          </button>
        </form>
      </section>

      <section className="panel">
        <h2>Usuários cadastrados</h2>
        {loading ? (
          <p className="hint">Carregando...</p>
        ) : users.length === 0 ? (
          <p className="hint">Nenhum usuário cadastrado.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Telefone</th>
                  <th>Perfil</th>
                  <th>Situação</th>
                  <th>Criado em</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => {
                  const self = user.id === currentUserId;
                  const locked = isLocked(user);
                  return (
                    <tr key={user.id}>
                      <td>
                        {editingPhoneId === user.id ? (
                          <div className="inline-edit">
                            <input
                              className="input-inline"
                              type="tel"
                              inputMode="numeric"
                              value={editPhone}
                              onChange={(e) => setEditPhone(e.target.value)}
                              aria-label={`Novo telefone de ${user.phone}`}
                              autoFocus
                            />
                            <button
                              className="btn btn-small btn-primary"
                              type="button"
                              disabled={busyId === user.id}
                              onClick={() => void savePhone(user)}
                            >
                              Salvar
                            </button>
                            <button
                              className="btn btn-small btn-ghost"
                              type="button"
                              disabled={busyId === user.id}
                              onClick={cancelEditPhone}
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <>
                            {user.phone}
                            {self ? <span className="tag">você</span> : null}
                          </>
                        )}
                      </td>
                      <td>{user.role === 'SUPER_ADMIN' ? 'Administrador' : 'Usuário'}</td>
                      <td>
                        <span className={user.active ? 'badge badge-ok' : 'badge badge-off'}>
                          {user.active ? 'Ativo' : 'Inativo'}
                        </span>
                        {locked ? (
                          <span className="badge badge-warn">
                            Bloqueado até {formatDate(user.lockedUntil)}
                          </span>
                        ) : null}
                        {user.mustChangePassword ? (
                          <span className="badge badge-info">Troca de senha pendente</span>
                        ) : null}
                      </td>
                      <td>{formatDate(user.createdAt)}</td>
                      <td className="actions">
                        {editingPhoneId !== user.id ? (
                          <button
                            className="btn btn-small"
                            type="button"
                            disabled={busyId === user.id}
                            onClick={() => startEditPhone(user)}
                          >
                            Editar telefone
                          </button>
                        ) : null}
                        {locked ? (
                          <button
                            className="btn btn-small"
                            type="button"
                            disabled={busyId === user.id}
                            onClick={() => unlock(user)}
                          >
                            Desbloquear
                          </button>
                        ) : null}
                        {!self ? (
                          <>
                            <button
                              className="btn btn-small"
                              type="button"
                              disabled={busyId === user.id}
                              onClick={() => resetPassword(user)}
                            >
                              Redefinir senha
                            </button>
                            <button
                              className="btn btn-small btn-ghost"
                              type="button"
                              disabled={busyId === user.id}
                              onClick={() => toggleActive(user)}
                            >
                              {user.active ? 'Desativar' : 'Ativar'}
                            </button>
                          </>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
