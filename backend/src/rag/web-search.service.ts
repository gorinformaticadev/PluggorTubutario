import { Injectable, Logger } from '@nestjs/common';
import { fetchPublicText, isPublicHttpUrl } from './link-fetcher';

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
  content: string;
  source: string; // mecanismo de busca
  score: number;
}

const USER_AGENT = 'Mozilla/5.0 (compatible; TributAI/1.0; pesquisa de apoio)';
const DEFAULT_MAX_RESULTS = 4;
const DEFAULT_PAGE_CHARS = 2500;
const CACHE_TTL_MS = 5 * 60 * 1000;
const SEARCH_TIMEOUT_MS = 12_000;

function strictInt(value: string | undefined, fallback: number, min: number, max: number): number {
  if (!value) return fallback;
  const n = Number(value.trim());
  if (!Number.isInteger(n) || n < min || n > max) return fallback;
  return n;
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const code = Number.parseInt(h, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, d) => {
      const code = Number.parseInt(d, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripTags(value: string): string {
  return decodeHtml(value.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function unwrapDuckDuckGoUrl(href: string): string {
  try {
    const abs = href.startsWith('//') ? `https:${href}` : href;
    const url = new URL(abs, 'https://duckduckgo.com');
    const uddg = url.searchParams.get('uddg');
    return uddg && isHttpUrl(uddg) ? uddg : url.toString();
  } catch {
    return href;
  }
}

/** Extrai resultados da pagina HTML do DuckDuckGo. */
export function parseDuckDuckGoHtml(html: string): { title: string; url: string; snippet: string }[] {
  const results: { title: string; url: string; snippet: string }[] = [];
  const linkRegex = /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const matches: { index: number; title: string; url: string }[] = [];
  let m: RegExpExecArray | null;
  while ((m = linkRegex.exec(html)) !== null) {
    const url = unwrapDuckDuckGoUrl(decodeHtml(m[1]));
    const title = stripTags(m[2]);
    if (isHttpUrl(url) && title) {
      matches.push({ index: m.index, title, url });
    }
  }
  for (let i = 0; i < matches.length; i++) {
    const current = matches[i];
    const end = i + 1 < matches.length ? matches[i + 1].index : Math.min(html.length, current.index + 4000);
    const block = html.slice(current.index, end);
    const snippetMatch = block.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/i);
    const snippet = snippetMatch ? stripTags(snippetMatch[1]) : '';
    results.push({ title: current.title, url: current.url, snippet });
  }
  return results;
}

@Injectable()
export class WebSearchService {
  private readonly logger = new Logger('WebSearchService');
  private readonly cache = new Map<string, { at: number; results: WebSearchResult[] }>();

  enabled(): boolean {
    return (process.env.WEB_SEARCH_ENABLED ?? 'true').trim().toLowerCase() !== 'false';
  }

  maxResults(): number {
    return strictInt(process.env.WEB_SEARCH_MAX_RESULTS, DEFAULT_MAX_RESULTS, 1, 8);
  }

  private pageChars(): number {
    return strictInt(process.env.WEB_SEARCH_PAGE_CHARS, DEFAULT_PAGE_CHARS, 400, 8000);
  }

  /** Pesquisa em varias fontes externas e devolve trechos com fonte e URL. */
  async search(query: string): Promise<WebSearchResult[]> {
    if (!this.enabled()) return [];
    const clean = query.trim();
    if (!clean) return [];
    const key = clean.toLowerCase().replace(/\s+/g, ' ').slice(0, 300);
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
      return cached.results.map((r) => ({ ...r }));
    }

    const discovered = await this.discover(clean);
    const results = await this.enrichDiscovered(discovered, this.maxResults());
    this.storeCache(key, results);
    return results;
  }

  /**
   * Filtra URLs privadas, seleciona origens distintas e completa o conteudo das paginas.
   * Reutilizado pelos adaptadores de pesquisa da central de IA.
   */
  async enrichDiscovered(
    discovered: { title: string; url: string; snippet: string; source: string }[],
    maxResults: number = this.maxResults(),
  ): Promise<WebSearchResult[]> {
    const found = discovered.filter((item) => isPublicHttpUrl(item.url));
    if (found.length === 0) {
      return [];
    }
    // Mantem ate N resultados e prioriza origens distintas (varias fontes).
    const selected: typeof found = [];
    const hosts = new Set<string>();
    for (const item of found) {
      if (selected.length >= maxResults) break;
      let host = '';
      try {
        host = new URL(item.url).hostname.toLowerCase();
      } catch {
        continue;
      }
      if (hosts.has(host) && selected.length > 0) continue;
      hosts.add(host);
      selected.push(item);
    }
    for (const item of found) {
      if (selected.length >= maxResults) break;
      if (!selected.some((s) => s.url === item.url)) selected.push(item);
    }

    const enriched = await Promise.all(
      selected.map(async (item, rank) => {
        let content = item.snippet;
        let title = item.title;
        let url = item.url;
        try {
          const page = await fetchPublicText(item.url, this.pageChars());
          if (page.text.length >= 80) {
            content = page.text;
            if (page.title) title = page.title;
            url = page.url;
          }
        } catch {
          // Se a pagina nao puder ser lida, usa o trecho do mecanismo de busca.
        }
        return {
          title: title.slice(0, 180),
          url,
          snippet: item.snippet.slice(0, 400),
          content,
          source: item.source,
          score: Math.max(0.1, 1 - rank * 0.15),
        };
      }),
    );
    return enriched.filter((r) => r.content.trim().length > 0);
  }

  private storeCache(key: string, results: WebSearchResult[]): void {
    if (this.cache.size > 100) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { at: Date.now(), results });
  }

  private async discover(query: string): Promise<{ title: string; url: string; snippet: string; source: string }[]> {
    // Ordem: SearXNG proprio -> Brave -> Tavily -> DuckDuckGo (sem chave) + Wikipedia.
    const searx = process.env.SEARXNG_URL?.trim();
    if (searx) {
      const r = await this.fromSearxng(searx, query);
      if (r.length > 0) return r;
    }
    if (process.env.BRAVE_SEARCH_API_KEY?.trim()) {
      const r = await this.fromBrave(query);
      if (r.length > 0) return r;
    }
    if (process.env.TAVILY_API_KEY?.trim()) {
      const r = await this.fromTavily(query);
      if (r.length > 0) return r;
    }
    const ddg = await this.fromDuckDuckGo(query);
    const wiki = await this.fromWikipedia(query);
    const merged = [...ddg, ...wiki];
    const seen = new Set<string>();
    return merged.filter((item) => {
      if (seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    });
  }

  private async fetchJson(url: string, init?: RequestInit): Promise<any | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        ...init,
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT, ...(init?.headers ?? {}) },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch (err) {
      this.logger.warn(`Busca externa falhou (${err instanceof Error ? err.message : 'erro'}).`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fromSearxng(base: string, query: string): Promise<{ title: string; url: string; snippet: string; source: string }[]> {
    const url = `${base.replace(/\/$/, '')}/search?q=${encodeURIComponent(query)}&format=json&language=pt-BR`;
    const data = await this.fetchJson(url);
    const items = Array.isArray(data?.results) ? data.results : [];
    return items
      .map((it: any) => ({
        title: String(it?.title ?? '').trim(),
        url: String(it?.url ?? '').trim(),
        snippet: String(it?.content ?? '').trim(),
        source: 'SearXNG',
      }))
      .filter((it: any) => it.title && isHttpUrl(it.url));
  }

  private async fromBrave(query: string): Promise<{ title: string; url: string; snippet: string; source: string }[]> {
    const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${this.maxResults()}&country=br&search_lang=pt`;
    const data = await this.fetchJson(url, {
      headers: { Accept: 'application/json', 'X-Subscription-Token': process.env.BRAVE_SEARCH_API_KEY!.trim() },
    });
    const items = Array.isArray(data?.web?.results) ? data.web.results : [];
    return items
      .map((it: any) => ({
        title: String(it?.title ?? '').trim(),
        url: String(it?.url ?? '').trim(),
        snippet: String(it?.description ?? '').trim(),
        source: 'Brave Search',
      }))
      .filter((it: any) => it.title && isHttpUrl(it.url));
  }

  private async fromTavily(query: string): Promise<{ title: string; url: string; snippet: string; source: string }[]> {
    const data = await this.fetchJson('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: process.env.TAVILY_API_KEY!.trim(),
        query,
        max_results: this.maxResults(),
        search_depth: 'basic',
      }),
    });
    const items = Array.isArray(data?.results) ? data.results : [];
    return items
      .map((it: any) => ({
        title: String(it?.title ?? '').trim(),
        url: String(it?.url ?? '').trim(),
        snippet: String(it?.content ?? '').trim(),
        source: 'Tavily',
      }))
      .filter((it: any) => it.title && isHttpUrl(it.url));
  }

  private async fromDuckDuckGo(query: string): Promise<{ title: string; url: string; snippet: string; source: string }[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
    try {
      const res = await fetch('https://html.duckduckgo.com/html/', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
          'Accept-Language': 'pt-BR,pt;q=0.9',
        },
        body: `q=${encodeURIComponent(query)}&kl=br-pt`,
      });
      if (!res.ok) return [];
      const html = await res.text();
      return parseDuckDuckGoHtml(html)
        .slice(0, this.maxResults() + 2)
        .map((it) => ({ ...it, source: 'DuckDuckGo' }));
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  private async fromWikipedia(query: string): Promise<{ title: string; url: string; snippet: string; source: string }[]> {
    const url = `https://pt.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=2&utf8=1`;
    const data = await this.fetchJson(url);
    const items = Array.isArray(data?.query?.search) ? data.query.search : [];
    return items.map((it: any) => {
      const title = String(it?.title ?? '').trim();
      return {
        title,
        url: `https://pt.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s/g, '_'))}`,
        snippet: stripTags(String(it?.snippet ?? '')),
        source: 'Wikipedia',
      };
    }).filter((it: any) => it.title && isHttpUrl(it.url));
  }
}
