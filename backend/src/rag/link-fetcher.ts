import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const USER_AGENT = 'Mozilla/5.0 (compatible; TributAI/1.0; leitura de base de conhecimento)';
const MAX_PAGES = Number.parseInt(process.env.LINK_MAX_PAGES ?? '18', 10);
const MAX_TOTAL_CHARS = Number.parseInt(process.env.LINK_MAX_CHARS ?? '150000', 10);
const MAX_PAGE_CHARS = Number.parseInt(process.env.LINK_PAGE_CHARS ?? '12000', 10);
const MAX_HTML_BYTES = 2_000_000;
const PAGE_TIMEOUT_MS = 15_000;
const TOTAL_BUDGET_MS = 45_000;
const MAX_REDIRECTS = 5;

export interface FetchedPage {
  url: string;
  title: string;
  chars: number;
}

export interface FetchedLink {
  content: string;
  pages: FetchedPage[];
}

function isPrivateIPv4(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) {
    return true;
  }
  const [a, b] = p;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

function isPrivateIp(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (isIP(lower) === 4) {
    return isPrivateIPv4(lower);
  }
  if (lower === '::1' || lower === '::') {
    return true;
  }
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true;
  }
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) {
    return isPrivateIPv4(mapped[1]);
  }
  return false;
}

/** Valida protocolo e impede acesso a enderecos locais/privados (SSRF). */
async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Link invalido.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Somente links http ou https sao aceitos.');
  }
  if (url.username || url.password) {
    throw new Error('Link com usuario/senha nao e aceito.');
  }
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) {
    throw new Error('Links locais ou internos nao sao permitidos.');
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Links para enderecos privados nao sao permitidos.');
    }
    return url;
  }
  let addresses: { address: string }[];
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error(`Nao foi possivel resolver o dominio ${host}.`);
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) {
    throw new Error('Links para enderecos privados nao sao permitidos.');
  }
  return url;
}

async function requestPage(rawUrl: string): Promise<{ url: string; html: string; contentType: string }> {
  let current = await assertPublicUrl(rawUrl);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(current.toString(), {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
          'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.5',
        },
      });
    } catch (err) {
      clearTimeout(timer);
      const reason = (err as Error).name === 'AbortError' ? 'tempo esgotado' : (err as Error).message;
      throw new Error(`Falha ao acessar ${current.toString()}: ${reason}`);
    }
    clearTimeout(timer);

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error(`Redirecionamento sem destino em ${current.toString()}.`);
      }
      if (redirects === MAX_REDIRECTS) {
        throw new Error('Excesso de redirecionamentos no link.');
      }
      current = await assertPublicUrl(new URL(location, current).toString());
      continue;
    }
    if (!res.ok) {
      throw new Error(`O site respondeu HTTP ${res.status} em ${current.toString()}.`);
    }
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    const allowed =
      contentType.includes('text/html') ||
      contentType.includes('application/xhtml') ||
      contentType.startsWith('text/plain') ||
      contentType === '';
    if (!allowed) {
      throw new Error(`Tipo de conteudo nao suportado (${contentType || 'desconhecido'}) em ${current.toString()}.`);
    }
    const length = Number(res.headers.get('content-length') ?? '0');
    if (length > MAX_HTML_BYTES) {
      throw new Error(`Pagina muito grande em ${current.toString()}.`);
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > MAX_HTML_BYTES) {
      throw new Error(`Pagina muito grande em ${current.toString()}.`);
    }
    let html: string;
    if (contentType.includes('charset=iso-8859-1') || contentType.includes('charset=latin1')) {
      html = new TextDecoder('latin1').decode(buffer);
    } else {
      html = buffer.toString('utf8');
    }
    return { url: current.toString(), html, contentType };
  }
  throw new Error('Excesso de redirecionamentos no link.');
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  ordm: 'º', ordf: 'ª', laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…',
  aacute: 'á', agrave: 'à', acirc: 'â', atilde: 'ã', auml: 'ä',
  eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë',
  iacute: 'í', igrave: 'ì', icirc: 'î', iuml: 'ï',
  oacute: 'ó', ograve: 'ò', ocirc: 'ô', otilde: 'õ', ouml: 'ö',
  uacute: 'ú', ugrave: 'ù', ucirc: 'û', uuml: 'ü',
  ccedil: 'ç', Aacute: 'Á', Agrave: 'À', Acirc: 'Â', Atilde: 'Ã',
  Eacute: 'É', Ecirc: 'Ê', Iacute: 'Í', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ',
  Uacute: 'Ú', Ccedil: 'Ç', copy: '©', reg: '®', trade: '™', bull: '•', middot: '·',
};

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-zA-Z]+);/g, (m, name: string) => NAMED_ENTITIES[name] ?? m);
}

function cleanInline(value: string): string {
  return decodeEntities(value).replace(/\s+/g, ' ').trim();
}

function htmlToText(html: string): string {
  let source = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|canvas|iframe|object|embed|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?(template|slot)[^>]*>/gi, ' ')
    .replace(/<(nav|header|footer|aside|form|button|select|textarea)[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  const mainMatch = source.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const articleMatches = [...source.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)];
  const article = articleMatches.sort((a, b) => b[1].length - a[1].length)[0]?.[1] ?? '';
  if (mainMatch && mainMatch[1].length > 300) {
    source = mainMatch[1];
  } else if (article.length > 300) {
    source = article;
  } else {
    const body = source.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    if (body) {
      source = body[1];
    }
  }

  source = source
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|blockquote|pre|table|ul|ol|dl|dd|dt)>/gi, '\n')
    .replace(/<(h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ');
  source = decodeEntities(source);

  const lines = source
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line) => line.length > 0);

  // Remove sobras de interface dos sites (avaliacao do artigo, autor, navegacao).

  const kept: string[] = [];
  let dropAuthor = false;
  let lastWasUseful = false;
  for (const line of lines) {
    if (dropAuthor) {
      dropAuthor = false;
      if (line.length < 80) {
        continue;
      }
    }
    if (/^sobre o autor$/i.test(line)) {
      dropAuthor = true;
      lastWasUseful = false;
      continue;
    }
    if (/^(esse artigo foi \u00fatil\??|was this article helpful\??|esta p\u00e1gina foi \u00fatil\??)$/i.test(line)) {
      lastWasUseful = true;
      continue;
    }
    if (lastWasUseful && /^(sim|n\u00e3o|yes|no|\u00fatil|in\u00fatil)$/i.test(line)) {
      lastWasUseful = false;
      continue;
    }
    lastWasUseful = false;
    if (/^(compartilhar|share|post navigation|navega\u00e7\u00e3o de posts?|artigo anterior|pr\u00f3ximo artigo|previous post|next post|pesquisar|search)$/i.test(line)) {
      continue;
    }
    kept.push(line);
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function extractTitle(html: string, fallbackUrl: string): string {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const candidates = [og?.[1], title?.[1], h1?.[1]];
  for (const c of candidates) {
    if (!c) {
      continue;
    }
    const clean = cleanInline(c.replace(/<[^>]+>/g, ' '));
    if (clean) {
      return clean.slice(0, 180);
    }
  }
  try {
    return new URL(fallbackUrl).hostname;
  } catch {
    return fallbackUrl;
  }
}

const IGNORED_EXTENSIONS = /\.(jpe?g|png|gif|webp|svg|ico|css|js|mjs|json|xml|rss|pdf|zip|rar|7z|gz|mp4|mp3|avi|mov|woff2?|ttf|eot|xlsx?|docx?|pptx?)$/i;
const IGNORED_PATHS = /\/(wp-admin|wp-login|wp-content|wp-includes|wp-json|feed|comments|tag|tags|author|login|logout|signin|signup|register|cadastro|conta|minha-conta|suporte\/login|rev\/|sitemap|carrinho|checkout)(\/|$|\?)/i;
const IGNORED_ASSET_DIRS = /\/_(assets|wikijs|nuxt|next|static)\//i;

function isUsefulLink(url: URL, origin: URL): boolean {
  if (url.hostname.toLowerCase() !== origin.hostname.toLowerCase()) {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return false;
  }
  if (IGNORED_EXTENSIONS.test(url.pathname) || IGNORED_PATHS.test(url.pathname) || IGNORED_ASSET_DIRS.test(url.pathname)) {
    return false;
  }
  if (url.searchParams.has('s') || url.searchParams.has('share') || url.searchParams.has('replytocom')) {
    return false;
  }
  if (url.href.length > 500) {
    return false;
  }
  return true;
}

function extractLinks(html: string, baseUrl: string): string[] {
  let origin: URL;
  try {
    origin = new URL(baseUrl);
  } catch {
    return [];
  }
  const found: string[] = [];
  const seen = new Set<string>();
  const regex = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const raw = decodeEntities(match[1]).trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('mailto:') || raw.startsWith('tel:') || raw.startsWith('javascript:')) {
      continue;
    }
    let resolved: URL;
    try {
      resolved = new URL(raw, baseUrl);
    } catch {
      continue;
    }
    resolved.hash = '';
    if (!isUsefulLink(resolved, origin)) {
      continue;
    }
    const key = resolved.toString().replace(/\/$/, '');
    if (!seen.has(key)) {
      seen.add(key);
      found.push(resolved.toString());
    }
  }
  return found;
}

function trimToLimit(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  const cut = text.slice(0, limit);
  const lastBreak = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('. '));
  return (lastBreak > limit * 0.6 ? cut.slice(0, lastBreak + 1) : cut).trim();
}

function linkPriority(link: string, origin: URL): number {
  try {
    const url = new URL(link);
    const basePath = origin.pathname.endsWith('/') ? origin.pathname : `${origin.pathname.replace(/\/[^/]*$/, '')}/`;
    if (url.pathname === origin.pathname) {
      return 5;
    }
    if (url.pathname.includes('/artigos/') || url.pathname.includes('/artigo/')) {
      return 0;
    }
    if (url.pathname.startsWith(basePath)) {
      return 1;
    }
    return 2;
  } catch {
    return 3;
  }
}

/** Verificacao sincrona de URL publica http(s) (sem DNS), para filtrar candidatos. */
export function isPublicHttpUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) {
    return false;
  }
  if (isIP(host)) return !isPrivateIp(host);
  return true;
}

/**
 * Le uma pagina publica e devolve texto limpo (usado pela pesquisa web).
 * Aplica as mesmas protecoes SSRF e limites do leitor de links.
 */
export async function fetchPublicText(
  url: string,
  maxChars = 4000,
): Promise<{ url: string; title: string; text: string }> {
  const page = await requestPage(url);
  const isPlain = page.contentType.startsWith('text/plain');
  const fullText = isPlain
    ? page.html.replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim()
    : htmlToText(page.html);
  const title = isPlain ? new URL(page.url).hostname : extractTitle(page.html, page.url);
  const limit = Number.isFinite(maxChars) && maxChars > 200 ? maxChars : 4000;
  return { url: page.url, title, text: trimToLimit(fullText, limit) };
}

/**
 * Le um link publico e, dentro do limite de paginas, tambem le paginas
 * relacionadas do mesmo site (artigos, subcategorias, versoes).
 */
export async function fetchLinkContent(url: string): Promise<FetchedLink> {
  const first = await requestPage(url);
  const origin = new URL(first.url);
  const startedAt = Date.now();
  const visited = new Set<string>();
  const pages: FetchedPage[] = [];
  const blocks: string[] = [];
  let totalChars = 0;

  const firstHtml = first.contentType.startsWith('text/plain') ? '' : first.html;
  const firstText = first.contentType.startsWith('text/plain')
    ? first.html.replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim()
    : htmlToText(first.html);
  const firstTitle = first.contentType.startsWith('text/plain')
    ? origin.hostname
    : extractTitle(first.html, first.url);
  let firstBody = trimToLimit(firstText, MAX_PAGE_CHARS);
  if (!firstBody) {
    throw new Error('Nao foi possivel extrair texto util do link (a pagina pode depender de JavaScript ou exigir login).');
  }
  visited.add(first.url.replace(/\/$/, ''));
  if (firstText.length > firstBody.length) {
    firstBody = `${firstBody}\n[pagina truncada]`;
  }
  pages.push({ url: first.url, title: firstTitle, chars: firstText.length });
  blocks.push(`## ${firstTitle}\nFonte: ${first.url}\n${firstBody}`);
  totalChars += firstBody.length;

  if (firstText.length < 80) {
    throw new Error('O link retornou pouco texto util (a pagina pode depender de JavaScript ou exigir login).');
  }

  const queue: { url: string; priority: number }[] = [];
  const enqueue = (html: string, base: string) => {
    if (pages.length + queue.length >= MAX_PAGES * 2) {
      return;
    }
    for (const link of extractLinks(html, base)) {
      const key = link.replace(/\/$/, '');
      if (!visited.has(key) && !queue.some((q) => q.url.replace(/\/$/, '') === key)) {
        queue.push({ url: link, priority: linkPriority(link, origin) });
      }
    }
  };
  if (firstHtml) {
    enqueue(firstHtml, first.url);
  }

  const maxPages = Number.isFinite(MAX_PAGES) && MAX_PAGES > 0 ? MAX_PAGES : 18;
  while (queue.length > 0 && pages.length < maxPages && totalChars < MAX_TOTAL_CHARS) {
    if (Date.now() - startedAt > TOTAL_BUDGET_MS) {
      break;
    }
    queue.sort((a, b) => a.priority - b.priority);
    const next = queue.shift()!;
    const key = next.url.replace(/\/$/, '');
    if (visited.has(key)) {
      continue;
    }
    visited.add(key);
    try {
      const page = await requestPage(next.url);
      const finalKey = page.url.replace(/\/$/, '');
      visited.add(finalKey);
      if (page.contentType.startsWith('text/plain')) {
        const text = trimToLimit(page.html.replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim(), MAX_PAGE_CHARS);
        if (text.length >= 80) {
          pages.push({ url: page.url, title: origin.hostname, chars: text.length });
          blocks.push(`## ${origin.hostname}\nFonte: ${page.url}\n${text}`);
          totalChars += text.length;
        }
        continue;
      }
      const title = extractTitle(page.html, page.url);
      const fullText = htmlToText(page.html);
      const text = trimToLimit(fullText, MAX_PAGE_CHARS);
      if (text.length >= 80) {
        pages.push({ url: page.url, title, chars: fullText.length });
        blocks.push(`## ${title}\nFonte: ${page.url}\n${text}`);
        totalChars += text.length;
      }
      if (pages.length < maxPages && totalChars < MAX_TOTAL_CHARS) {
        enqueue(page.html, page.url);
      }
    } catch {
      // Ignora paginas filhas inacessiveis e segue com as demais.
    }
  }

  return { content: blocks.join('\n\n'), pages };
}
