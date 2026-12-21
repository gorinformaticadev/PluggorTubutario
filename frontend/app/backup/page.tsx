'use client';
import { useEffect, useState } from 'react';

export default function BackupPage() {
  const [backups, setBackups] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState('');

  async function load() {
    const res = await fetch('/api/backup', { credentials: 'include' });
    const data = await res.json();
    setBackups(data.backups ?? []);
  }
  useEffect(() => { load(); }, []);

  async function run() {
    setRunning(true);
    setResult('');
    try {
      const res = await fetch('/api/backup', { method: 'POST', credentials: 'include' });
      const data = await res.json();
      setResult(data.ok ? 'Backup concluído.' : (data.error ?? 'Falha.'));
      await load();
    } catch {
      setResult('Erro de comunicação.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <main style={{ maxWidth: 900, margin: '2rem auto', padding: '0 1rem' }}>
      <h1>Backup</h1>
      <button onClick={run} disabled={running}>{running ? 'Executando...' : 'Executar backup agora'}</button>
      {result && <p>{result}</p>}
      <h2>Backups existentes</h2>
      {backups.length === 0 && <p>Nenhum backup encontrado.</p>}
      <ul>{backups.map((b) => <li key={b}>{b}</li>)}</ul>
    </main>
  );
}
