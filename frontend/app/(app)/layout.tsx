import { redirect } from 'next/navigation';
import AppShell from '@/components/AppShell';
import { getMe } from '@/lib/api';
import { hasAcceptedCurrentTerms } from '@/lib/terms';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  if (!me) {
    redirect('/login');
  }
  if (me.mustChangePassword) {
    redirect('/trocar-senha');
  }
  if (!hasAcceptedCurrentTerms(me)) {
    redirect('/termos');
  }
  return <AppShell user={me}>{children}</AppShell>;
}
