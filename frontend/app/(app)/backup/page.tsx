import { redirect } from 'next/navigation';
import BackupManager from '@/components/BackupManager';
import { getMe } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function BackupPage() {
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
        <h1 className="title">Backup</h1>
        <p className="subtitle">Execute backups manuais e consulte os arquivos existentes.</p>
      </div>
      <BackupManager />
    </main>
  );
}
