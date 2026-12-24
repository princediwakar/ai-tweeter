import { parseStringPromise } from 'xml2js';
import type { FetchFeedResult, ParsedFeedItem, SourceType } from './types';

const DEFAULT_UA = 'AutoGrowthBot/1.0 (+https://aitweeter.vercel.app)';
const REDDIT_UA = 'web:autogrowth-rss:v1.0 (by /u/autogrowth_app)';

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'ref',
  'mc_cid',
  'mc_eid',
  'igshid',
]);

export function canonicalizeUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol === 'http:') u.protocol = 'https:';
    u.hash = '';
    for (const key of Array.from(u.searchParams.keys())) {
      if (TRACKING_PARAMS.has(key.toLowerCase()) || key.toLowerCase().startsWith('utm_')) {
        u.searchParams.delete(key);
      }
    }
    const str = u.toString();
    return str.length > 8 && str.endsWith('/') && u.pathname !== '/' ? str.slice(0, -1) : str;
  } catch {
    return rawUrl.trim();
  }
}

export function stripHtml(html: string): string {
  if (!html) return '';
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&#(\d+);/g, (_, num) => {
      const code = parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/submitted by\s+\/u\/\S+\s*(\[link\]\s*\[comments\])?/gi, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function textOf(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj._ === 'string') return obj._;
  }
  return '';
}

function extractAtomLink(linkField: unknown): string {
  if (!linkField) return '';
  const candidates = Array.isArray(linkField) ? linkField : [linkField];
  for (const c of candidates) {
    if (typeof c === 'string') return c;
    if (c && typeof c === 'object') {
      const attrs = (c as Record<string, Record<string, string>>).$;
      if (attrs?.href && (!attrs.rel || attrs.rel === 'alternate')) {
        return attrs.href;
      }
    }
  }
  const first = candidates[0] as Record<string, Record<string, string>> | undefined;
  return first?.$?.href || '';
}

function parseDate(raw: string): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function buildSourceFetchUrl(type: SourceType, urlOrQuery: string): string {
  const trimmed = urlOrQuery.trim();
  if (type === 'google_news') {
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://news.google.com/rss/search?q=${encodeURIComponent(trimmed)}&hl=en-IN&gl=IN&ceid=IN:en`;
  }
  if (type === 'reddit_rss') {
    if (/^https?:\/\//i.test(trimmed)) {
      return trimmed.endsWith('.rss') ? trimmed : `${trimmed.replace(/\/$/, '')}/.rss`;
    }
    const sub = trimmed.replace(/^\/?r\//i, '').replace(/\/+$/, '');
    return `https://www.reddit.com/r/${encodeURIComponent(sub)}/.rss`;
  }
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export async function fetchFeed(type: SourceType, urlOrQuery: string, limit = 25): Promise<FetchFeedResult> {
  const targetUrl = buildSourceFetchUrl(type, urlOrQuery);
  const ua = type === 'reddit_rss' ? REDDIT_UA : DEFAULT_UA;

  try {
    const res = await fetch(targetUrl, {
      headers: {
        'User-Agent': ua,
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      const hint =
        res.status === 429
          ? ' (rate-limited by host)'
          : res.status === 403
          ? ' (blocked/forbidden by host)'
          : res.status === 404
          ? ' (feed not found)'
          : '';
      return { items: [], error: `HTTP ${res.status}${hint}` };
    }

    const xml = (await res.text()).trim();
    if (!xml) {
      return { items: [], error: 'Feed returned an empty response' };
    }
    if (/^<!doctype html|^<html/i.test(xml)) {
      return { items: [], error: 'URL returned an HTML webpage instead of an RSS/Atom XML feed' };
    }

    const parsed = await parseStringPromise(xml, {
      explicitArray: false,
      trim: true,
      strict: false,
      normalizeTags: false,
    });

    const items: ParsedFeedItem[] = [];

    // RSS 2.0 or RSS 1.0/RDF
    const rssRaw = parsed?.rss?.channel?.item || parsed?.RSS?.CHANNEL?.ITEM || parsed?.['rdf:RDF']?.item;
    if (rssRaw) {
      const list = Array.isArray(rssRaw) ? rssRaw : [rssRaw];
      for (const it of list) {
        if (items.length >= limit) break;
        const title = stripHtml(textOf(it.title || it.TITLE));
        const url = textOf(it.link || it.LINK || it.guid || it.GUID).trim();
        if (!title || !url || !/^https?:\/\//i.test(url)) continue;
        const descRaw = textOf(it.description || it.DESCRIPTION);
        const encodedRaw = textOf(it['content:encoded'] || it['CONTENT:ENCODED'] || it.content);
        const snippet = stripHtml(descRaw).slice(0, 500);
        const fullText = stripHtml(encodedRaw || descRaw);
        const pubRaw = textOf(it.pubDate || it.PUBDATE || it['dc:date'] || it['DC:DATE']);
        items.push({
          title,
          url,
          canonicalUrl: canonicalizeUrl(url),
          snippet: snippet || fullText.slice(0, 500),
          fullText,
          publishedAt: parseDate(pubRaw),
        });
      }
      return { items };
    }

    // Atom (Reddit .rss, Substack/dev blogs, etc.)
    const atomRaw = parsed?.feed?.entry || parsed?.FEED?.ENTRY;
    if (atomRaw) {
      const list = Array.isArray(atomRaw) ? atomRaw : [atomRaw];
      for (const it of list) {
        if (items.length >= limit) break;
        const title = stripHtml(textOf(it.title || it.TITLE));
        const url = extractAtomLink(it.link || it.LINK).trim();
        if (!title || !url || !/^https?:\/\//i.test(url)) continue;
        const contentRaw = textOf(it.content || it.CONTENT);
        const summaryRaw = textOf(it.summary || it.SUMMARY);
        const fullText = stripHtml(contentRaw || summaryRaw);
        const snippet = stripHtml(summaryRaw || contentRaw).slice(0, 500);
        const pubRaw = textOf(it.published || it.updated || it.PUBLISHED || it.UPDATED);
        items.push({
          title,
          url,
          canonicalUrl: canonicalizeUrl(url),
          snippet: snippet || fullText.slice(0, 500),
          fullText,
          publishedAt: parseDate(pubRaw),
        });
      }
      return { items };
    }

    return { items: [], error: 'Unrecognized XML format (expected RSS 2.0 or Atom feed)' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { items: [], error: msg };
  }
}

function isLikelyBlocked(text: string): boolean {
  if (!text || text.trim().length < 200) return true;
  return /enable javascript|verify you are human|captcha|attention required|cloudflare|access denied|subscribe to read/i.test(
    text.slice(0, 1200)
  );
}

/**
 * Enriches ONLY the picked article:
 * 1. Uses inline RSS <content:encoded> / Atom <content> when already substantial (>= 600 chars)
 * 2. Tries Jina Reader (10s timeout)
 * 3. Falls back to direct fetch + @mozilla/readability (8s timeout)
 * 4. Falls back to existing snippet
 */
export async function enrichArticleContent(
  url: string,
  existingText: string = ''
): Promise<{ text: string; method: 'rss_inline' | 'jina' | 'readability' | 'snippet' }> {
  const cleanExisting = existingText.trim();
  if (cleanExisting.length >= 600) {
    return { text: cleanExisting.slice(0, 8000), method: 'rss_inline' };
  }

  let targetUrl = url;
  // Google News RSS URLs are opaque redirect wrappers; try resolving once without throwing.
  if (targetUrl.includes('news.google.com/rss/articles/')) {
    try {
      const r = await fetch(targetUrl, {
        headers: { 'User-Agent': DEFAULT_UA },
        redirect: 'follow',
        signal: AbortSignal.timeout(6000),
      });
      if (r.url && !r.url.includes('news.google.com')) {
        targetUrl = r.url;
      } else {
        return { text: cleanExisting, method: 'snippet' };
      }
    } catch {
      return { text: cleanExisting, method: 'snippet' };
    }
  }

  // Try Jina Reader first
  try {
    const res = await fetch(`https://r.jina.ai/${targetUrl}`, {
      headers: {
        'X-Return-Format': 'markdown',
        'X-Target-Selector': 'main, article, .content',
      },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const md = (await res.text()).trim();
      if (!isLikelyBlocked(md) && md.length > cleanExisting.length) {
        return { text: md.slice(0, 8000), method: 'jina' };
      }
    }
  } catch {
    // Fall through to Readability
  }

  // Local Readability fallback
  try {
    const res = await fetch(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AutoGrowthBot/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const html = await res.text();
      // Lazy-load jsdom/readability so Trigger.dev indexing doesn't choke on jsdom's CSS asset path.
      const [{ JSDOM, VirtualConsole }, { Readability }] = await Promise.all([
        import('jsdom'),
        import('@mozilla/readability'),
      ]);
      const vc = new VirtualConsole();
      vc.on('error', () => {});
      const dom = new JSDOM(html, { url: targetUrl, virtualConsole: vc });
      const reader = new Readability(dom.window.document);
      const article = reader.parse();
      const text = (article?.textContent || '').replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      if (!isLikelyBlocked(text) && text.length > cleanExisting.length) {
        return { text: text.slice(0, 8000), method: 'readability' };
      }
    }
  } catch {
    // Fall through to snippet
  }

  return { text: cleanExisting, method: 'snippet' };
}
