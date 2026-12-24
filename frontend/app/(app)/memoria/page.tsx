import { redirect } from 'next/navigation';
import MemoryManager from '@/components/MemoryManager';
import { getMe } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function MemoryPage() {
  const me = await getMe();
  if (!me) redirect('/login');
  if (me.mustChangePassword) redirect('/trocar-senha');
  return (
    <main className="content content-wide">
      <div className="page-head">
        <span className="eyebrow">Memória</span>
        <h1 className="title">Memória pessoal</h1>
        <p className="subtitle">Gerencie sua memória individual com isolamento e versionamento.</p>
      </div>
      <MemoryManager />
    </main>
  );
}
