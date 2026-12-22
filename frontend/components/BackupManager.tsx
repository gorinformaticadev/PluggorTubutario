'use client';

import { useEffect, useState } from 'react';

export default function BackupManager() {
  const [backups, setBackups] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState('');
  const [resultOk, setResultOk] = useState(true);
  const [loading, setLoading] = useState(true);

  async function load() {
    try {
      const res = await fetch('/api/backup', { credentials: 'include' });
      const data = await res.json().catch(() => null);
      setBackups(data?.backups ?? []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function run() {
    setRunning(true);
    setResult('');
    try {
      const res = await fetch('/api/backup', { method: 'POST', credentials: 'include' });
      const data = await res.json().catch(() => null);
      const ok = Boolean(res.ok && data?.ok);
      setResultOk(ok);
      setResult(ok ? 'Backup concluído.' : (data?.error ?? data?.message ?? 'Falha ao executar backup.'));
      await load();
    } catch {
      setResultOk(false);
      setResult('Erro de comunicação.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="stack">
      <section className="panel">
        <div className="section-head">
          <div>
            <h2>Backup manual</h2>
            <p className="hint">
              Gera uma cópia de segurança do banco de dados, documentos e configurações.
            </p>
          </div>
          <button className="btn btn-primary" type="button" onClick={run} disabled={running}>
            {running ? 'Executando...' : 'Executar backup agora'}
          </button>
        </div>
        {result ? (
          <div className={`alert ${resultOk ? 'alert-ok' : 'alert-error'}`} role="status">
            {result}
          </div>
        ) : null}
      </section>

      <section className="panel">
        <div className="section-head">
          <div>
            <h2>Backups existentes</h2>
            <p className="hint">{backups.length} arquivo(s) encontrados.</p>
          </div>
        </div>
        {loading ? (
          <p className="hint">Carregando...</p>
        ) : backups.length === 0 ? (
          <div className="empty-state">
            <strong>Nenhum backup encontrado.</strong>
            <p>Execute um backup manual para criar o primeiro arquivo.</p>
          </div>
        ) : (
          <ul className="list">
            {backups.map((b) => (
              <li key={b} className="item">
                <code className="backup-name">{b}</code>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
