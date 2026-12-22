import { redirect } from 'next/navigation';
import AppHeader from '@/components/AppHeader';
import TermsAcceptance from '@/components/TermsAcceptance';
import { getMe } from '@/lib/api';
import {
  CURRENT_TERMS_EFFECTIVE_DATE,
  CURRENT_TERMS_VERSION,
  hasAcceptedCurrentTerms,
} from '@/lib/terms';

export const dynamic = 'force-dynamic';

export default async function TermsPage() {
  const me = await getMe();
  if (!me) {
    redirect('/login');
  }
  if (me.mustChangePassword) {
    redirect('/trocar-senha');
  }
  const accepted = hasAcceptedCurrentTerms(me);

  return (
    <div className="shell">
      <AppHeader user={me} />
      <main className="content content-wide">
        <div className="page-head">
          <span className="eyebrow">LGPD</span>
          <h1 className="title">Termos de Uso e Privacidade</h1>
          <p className="subtitle">
            Versão {CURRENT_TERMS_VERSION} · vigente desde {CURRENT_TERMS_EFFECTIVE_DATE}. Leia com
            atenção antes de usar o TributAI.
          </p>
        </div>
        <TermsAcceptance accepted={accepted} acceptedAt={me.termsAcceptedAt} />
      </main>
    </div>
  );
}
