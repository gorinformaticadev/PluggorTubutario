import Link from 'next/link';
import { getHealth, getMe } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const [me, health] = await Promise.all([getMe(), getHealth()]);
  const backendOk = health?.status === 'ok';
  const ollamaOk = Boolean(health?.ollama?.reachable);
  const modelOk = Boolean(health?.ollama?.modelAvailable);
  const isAdmin = me?.role === 'SUPER_ADMIN';

  return (
    <main className="content content-wide">
      <section className="hero-card">
        <div className="hero-glow" />
        <div className="hero-text">
          <span className="eyebrow">Painel inicial</span>
          <h1 className="hero-title">
            Olá {isAdmin ? 'Administrador' : 'Usuário'}, bem-vindo ao Tribut<span>AI</span>
          </h1>
          <p className="subtitle hero-subtitle">
            Consulte a base de conhecimento, acompanhe as atualizações tributárias e converse com o
            assistente de IA sem sair da página.
          </p>
          <div className="hero-actions">
            <Link className="btn btn-primary" href="/documentos">
              Base de conhecimento
            </Link>
            <Link className="btn" href="/atualizacoes">
              Atualizações tributárias
            </Link>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h2 className="section-title">Status do sistema</h2>
            <p className="hint">Monitoramento em tempo real dos componentes locais.</p>
          </div>
          <span className={`badge ${backendOk ? 'badge-ok' : 'badge-warn'}`}>
            {health ? (backendOk ? 'Operacional' : 'Degradado') : 'Indisponível'}
          </span>
        </div>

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
          {isAdmin ? 'Administrador' : 'Usuário'}.
        </p>
      </section>
    </main>
  );
}
