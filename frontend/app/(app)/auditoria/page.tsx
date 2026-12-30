import { redirect } from 'next/navigation';
import AuditManager from '@/components/AuditManager';
import { getMe } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function AuditPage() {
  const me = await getMe();
  if (!me) redirect('/login');
  if (me.mustChangePassword) redirect('/trocar-senha');

  return (
    <main className="content content-wide">
      <div className="page-head">
        <span className="eyebrow">Governança</span>
        <h1 className="title">Auditoria e exclusões</h1>
        <p className="subtitle">
          Acompanhe solicitações de exclusão, reprocesse falhas e consulte eventos de auditoria do
          seu escopo.
        </p>
      </div>
      <AuditManager isGlobalAdmin={me.role === 'SUPER_ADMIN'} />
    </main>
  );
}
