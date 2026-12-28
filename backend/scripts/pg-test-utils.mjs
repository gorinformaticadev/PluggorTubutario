const TEST_MARKER = /(^|[._-])(test|tests|testing|ci|homolog|homologacao|qa)([._-]|$)/i;
const PROD_MARKER = /(prod|production|producao|prd)/i;
const ADMIN_DB = /^(postgres|template1)$/i;
const ADMIN_MARKER = /(^|[._-])(admin|maintenance)([._-]|$)/i;
const ALLOWED_SYS_DBS = new Set(['postgres', 'template0', 'template1']);
// Termos que indicam produção quando aparecem como segmento isolado do
// hostname, separados por ponto, hífen ou underscore (ex.: db-prod,
// postgres-production, pg_producao, live). Prefixos como "product" ou
// "liverpool" não são tratados como produção.
const PROD_HOST_MARKER = /(^|[._-])(prod|production|producao|prd|live)([._-]|$)/i;

export function normalizeHost(host) {
  return String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
}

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
    host: normalizeHost(url.hostname),
    port: url.port || '5432',
    username: decodeURIComponent(url.username || ''),
  };
}

export function parseAllowedHosts(raw = process.env.PG_TEST_ALLOWED_HOSTS) {
  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    throw new Error(
      'Recusado: PG_TEST_ALLOWED_HOSTS é obrigatória para autorizar operações destrutivas PostgreSQL. ' +
        'Informe a lista explícita de hosts de teste, ex.: "127.0.0.1,localhost".',
    );
  }
  const hosts = raw
    .split(',')
    .map((h) => normalizeHost(h))
    .filter(Boolean);
  // Aceita apenas hostnames/IPs simples; não aceita curinga "*" nem portas.
  for (const host of hosts) {
    if (host === '*' || host.includes('*') || host.includes(':') || /[/\s]/.test(host)) {
      throw new Error(
        `Recusado: entrada inválida em PG_TEST_ALLOWED_HOSTS: "${host}". Use hostnames ou IPs exatos, sem curinga.`,
      );
    }
  }
  if (hosts.length === 0) {
    throw new Error('Recusado: PG_TEST_ALLOWED_HOSTS não contém nenhum host autorizado.');
  }
  return hosts;
}

export function assertAuthorizedHost(info, { allowedHosts = parseAllowedHosts(), label = 'DATABASE_URL' } = {}) {
  const host = normalizeHost(info.host);
  if (PROD_HOST_MARKER.test(host)) {
    throw new Error(
      `Recusado: o host "${host}" de ${label} parece ser um servidor de produção e nunca é autorizado.`,
    );
  }
  if (!allowedHosts.includes(host)) {
    throw new Error(
      `Recusado: o host "${host}" de ${label} não está em PG_TEST_ALLOWED_HOSTS (${allowedHosts.join(', ')}).`,
    );
  }
  return host;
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
  // O sufixo _test não basta: o servidor precisa constar da lista explícita.
  const allowedHosts = parseAllowedHosts();
  assertAuthorizedHost(info, { allowedHosts, label: sourceLabel });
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
  const targetHost = normalizeHost(target.host);
  const adminHost = normalizeHost(admin.host);
  if (targetHost !== adminHost || target.port !== admin.port) {
    throw new Error(
      `Recusado: DATABASE_URL (${targetHost}:${target.port}) e PG_TEST_ADMIN_URL (${adminHost}:${admin.port}) devem apontar para o mesmo servidor PostgreSQL.`,
    );
  }
  if (target.database === admin.database) {
    throw new Error('Recusado: DATABASE_URL e PG_TEST_ADMIN_URL não podem apontar para o mesmo banco.');
  }
}
