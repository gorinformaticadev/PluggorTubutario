const TEST_MARKER = /(^|[._-])(test|tests|testing|ci|homolog|homologacao|qa)([._-]|$)/i;
const PROD_MARKER = /(prod|production|producao|prd)/i;
const ADMIN_DB = /^(postgres|template1)$/i;
const ADMIN_MARKER = /(^|[._-])(admin|maintenance)([._-]|$)/i;
const ALLOWED_SYS_DBS = new Set(['postgres', 'template0', 'template1']);

export function parsePgUrl(raw, label = 'DATABASE_URL') {
  if (!raw || typeof raw !== 'string') {
    throw new Error(`${label} não definida. Informe uma URL PostgreSQL de teste.`);
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label} inválida. Use o formato postgresql://usuario:senha@host:porta/banco.`);
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error(`${label} deve usar o protocolo postgresql:// (recebido: ${url.protocol}).`);
  }
  if (!url.hostname) {
    throw new Error(`${label} sem host.`);
  }
  const database = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  if (!database || database.includes('/')) {
    throw new Error(`${label} deve informar exatamente um nome de banco.`);
  }
  if (!/^[A-Za-z0-9_]+$/.test(database)) {
    throw new Error(`${label} contém nome de banco inválido: "${database}". Use apenas letras, números e "_".`);
  }
  return {
    raw,
    url,
    database,
    host: url.hostname.toLowerCase(),
    port: url.port || '5432',
    username: decodeURIComponent(url.username || ''),
  };
}

export function assertSafeTestDatabase(raw, { role = 'target', label } = {}) {
  if (process.env.TRIBUTAI_PG_TEST !== '1') {
    throw new Error('TRIBUTAI_PG_TEST=1 é obrigatório para qualquer operação destrutiva de teste PostgreSQL.');
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Recusado: NODE_ENV=production não pode executar limpeza de banco de testes.');
  }
  const sourceLabel = label || (role === 'admin' ? 'PG_TEST_ADMIN_URL' : 'DATABASE_URL');
  const info = parsePgUrl(raw, sourceLabel);
  const dbLower = info.database.toLowerCase();
  if (PROD_MARKER.test(info.database) || /prod|production|producao|prd/i.test(info.database)) {
    throw new Error(`Recusado: "${info.database}" parece ser banco de produção.`);
  }
  if (role === 'target') {
    if (ALLOWED_SYS_DBS.has(dbLower)) {
      throw new Error(`Recusado: "${info.database}" é banco de sistema, não banco de teste.`);
    }
    if (!TEST_MARKER.test(info.database)) {
      throw new Error(
        `Recusado: o banco de destino "${info.database}" não tem marcador explícito de teste. ` +
          'Use um nome como "tributai_pg_test" ou "tributai_ci_test".',
      );
    }
  } else {
    if (!ADMIN_DB.test(dbLower) && !ADMIN_MARKER.test(info.database)) {
      throw new Error(
        `Recusado: PG_TEST_ADMIN_URL deve apontar para o banco de manutenção "postgres" ou um banco com marcador "admin"/"maintenance" (recebido: "${info.database}").`,
      );
    }
  }
  return info;
}

export function quotePgIdent(name) {
  if (!/^[A-Za-z0-9_]+$/.test(name)) {
    throw new Error(`Identificador PostgreSQL inválido: "${name}".`);
  }
  return `"${name}"`;
}

export function assertSameServer(target, admin) {
  if (target.host !== admin.host || target.port !== admin.port) {
    throw new Error(
      `Recusado: DATABASE_URL (${target.host}:${target.port}) e PG_TEST_ADMIN_URL (${admin.host}:${admin.port}) devem apontar para o mesmo servidor PostgreSQL.`,
    );
  }
  if (target.database === admin.database) {
    throw new Error('Recusado: DATABASE_URL e PG_TEST_ADMIN_URL não podem apontar para o mesmo banco.');
  }
}
