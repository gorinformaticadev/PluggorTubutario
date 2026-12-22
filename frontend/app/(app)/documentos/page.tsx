import { redirect } from 'next/navigation';
import DocumentsManager from '@/components/DocumentsManager';
import { getMe } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function DocumentsPage() {
  const me = await getMe();
  if (!me) {
    redirect('/login');
  }
  if (me.mustChangePassword) {
    redirect('/trocar-senha');
  }

  return (
    <main className="content content-wide">
      <div className="page-head">
        <span className="eyebrow">Conhecimento</span>
        <h1 className="title">Base de conhecimento</h1>
        <p className="subtitle">
          Cadastre e edite documentos de conhecimento e atualizações tributárias usados pelo
          assistente.
        </p>
      </div>
      <DocumentsManager isAdmin={me.role === 'SUPER_ADMIN'} />
    </main>
  );
}
