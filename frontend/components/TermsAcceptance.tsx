'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch } from '@/lib/client';
import { CURRENT_TERMS_VERSION, TERMS_SECTIONS } from '@/lib/terms';

export default function TermsAcceptance({
  accepted,
  acceptedAt,
}: {
  accepted: boolean;
  acceptedAt: string | null;
}) {
  const router = useRouter();
  const [checked, setChecked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function accept() {
    if (!checked || loading) {
      return;
    }
    setLoading(true);
    setError('');
    try {
      await apiFetch<{ ok: boolean }>('/api/auth/accept-terms', {
        method: 'POST',
        body: JSON.stringify({ accepted: true, version: CURRENT_TERMS_VERSION }),
      });
      router.replace('/');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível registrar o aceite.');
      setLoading(false);
    }
  }

  return (
    <div className="stack">
      {accepted ? (
        <div className="alert alert-ok" role="status">
          Você já aceitou esta versão dos termos
          {acceptedAt ? ` em ${new Date(acceptedAt).toLocaleString('pt-BR')}` : ''}.{' '}
          <Link href="/">Voltar ao início</Link>
        </div>
      ) : (
        <div className="alert alert-warn" role="status">
          Para usar o TributAI, leia os termos abaixo e registre o seu aceite.
        </div>
      )}

      <article className="terms-doc" tabIndex={0} aria-label="Termos de Uso e Privacidade">
        {TERMS_SECTIONS.map((section, index) => (
          <section key={section.title} className="terms-section">
            <h2>
              {index + 1}. {section.title}
            </h2>
            {section.paragraphs?.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
            {section.items ? (
              <ul>
                {section.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
      </article>

      {!accepted ? (
        <section className="panel terms-accept">
          {error ? (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          ) : null}
          <label className="terms-check">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              disabled={loading}
            />
            <span>
              Li e compreendi os Termos de Uso e Privacidade (LGPD) na versão{' '}
              {CURRENT_TERMS_VERSION}. Estou ciente de que o TributAI é uma ferramenta de IA de
              apoio, que pode cometer erros, que não substitui profissional habilitado e que sou
              responsável pelas informações inseridas e pelas minhas senhas de acesso.
            </span>
          </label>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void accept()}
              disabled={!checked || loading}
            >
              {loading ? 'Registrando aceite...' : 'Aceitar e continuar'}
            </button>
            <span className="hint">
              O aceite registra data, hora, IP e navegador como evidência de consentimento.
            </span>
          </div>
        </section>
      ) : null}
    </div>
  );
}
