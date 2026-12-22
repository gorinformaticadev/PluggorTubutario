import { redirect } from 'next/navigation';
import UpdatesList from '@/components/UpdatesList';
import { getMe } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function UpdatesPage() {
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
        <span className="eyebrow">Tributário</span>
        <h1 className="title">Atualizações tributárias</h1>
        <p className="subtitle">
          Documentos do tipo &ldquo;Atualização tributária&rdquo; cadastrados na base de
          conhecimento.
        </p>
      </div>
      <UpdatesList isAdmin={me.role === 'SUPER_ADMIN'} />
    </main>
  );
}
