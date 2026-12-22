import { redirect } from 'next/navigation';
import AppShell from '@/components/AppShell';
import { getMe } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  if (!me) {
    redirect('/login');
  }
  if (me.mustChangePassword) {
    redirect('/trocar-senha');
  }
  return <AppShell user={me}>{children}</AppShell>;
}
