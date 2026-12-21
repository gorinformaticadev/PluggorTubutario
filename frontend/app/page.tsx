import { redirect } from 'next/navigation';
import AppHeader from '@/components/AppHeader';
import { getHealth, getMe } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const me = await getMe();
  if (!me) {
    redirect('/login');
  }
  if (me.mustChangePassword) {
    redirect('/trocar-senha');
  }

  const health = await getHealth();
  const backendOk = health?.status === 'ok';
  const ollamaOk = Boolean(health?.ollama?.reachable);
  const modelOk = Boolean(health?.ollama?.modelAvailable);

  return (
    <div className="shell">
      <AppHeader user={me} />
      <main className="content">
        <section className="card">
          <h1 className="title">Painel inicial</h1>
          <p className="subtitle">
            Olá. Você está autenticado no TributAI. O chat tributário, o painel administrativo
            completo e a base de conhecimento serão habilitados nas próximas etapas.
          </p>

          <ul className="list">
            <li className="item">
              <strong>Backend (API)</strong>
              <span className={backendOk ? 'ok' : 'bad'}>
                {health ? (backendOk ? 'Operacional' : 'Degradado') : 'Indisponível'}
              </span>
            </li>
            <li className="item">
              <strong>Banco de dados</strong>
              <span className={health?.database === 'ok' ? 'ok' : 'bad'}>
                {health?.database === 'ok' ? 'Operacional' : 'Indisponível'}
              </span>
            </li>
            <li className="item">
              <strong>Ollama (IA local)</strong>
              <span className={ollamaOk ? 'ok' : 'bad'}>
                {ollamaOk ? 'Operacional' : 'Indisponível'}
              </span>
            </li>
            <li className="item">
              <strong>Modelo ativo</strong>
              <span className={modelOk ? 'ok' : 'bad'}>
                {health?.ollama?.activeModel
                  ? `${health.ollama.activeModel}${modelOk ? '' : ' (não instalado)'}`
                  : 'Não configurado'}
              </span>
            </li>
          </ul>

          <p className="note">
            Versão do sistema: {health?.version ?? 'desconhecida'}. Perfil:{' '}
            {me.role === 'SUPER_ADMIN' ? 'Administrador' : 'Usuário'}.
          </p>
        </section>
      </main>
    </div>
  );
}
