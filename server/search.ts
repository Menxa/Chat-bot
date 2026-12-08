import type { SearchSource } from './types.ts';

function stripHtml(input: string): string {
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

export function extractLinksFromText(text: string): SearchSource[] {
  const results: SearchSource[] = [];
  const seen = new Set<string>();

  // 1. Markdown links: [title](https://...)
  const mdLinkRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = mdLinkRegex.exec(text)) !== null) {
    const title = match[1].trim();
    const url = match[2].replace(/[.,;:!?]+$/, '');
    if (!seen.has(url)) {
      seen.add(url);
      results.push({
        title: title || extractDomain(url),
        url,
        domain: extractDomain(url),
      });
    }
  }

  // 2. Bare URLs
  const bareUrlRegex = /https?:\/\/[^\s<>()[\]"']+/g;
  while ((match = bareUrlRegex.exec(text)) !== null) {
    const url = match[0].replace(/[.,;:!?]+$/, '');
    if (!seen.has(url)) {
      seen.add(url);
      results.push({
        title: extractDomain(url),
        url,
        domain: extractDomain(url),
      });
    }
  }

  return results;
}

export function mergeSources(
  ...lists: Array<SearchSource[] | undefined>
): SearchSource[] {
  const byUrl = new Map<string, SearchSource>();

  for (const list of lists) {
    if (!list) continue;
    for (const item of list) {
      if (!item.url || !item.url.startsWith('http')) continue;
      const cleanUrl = item.url.trim();
      const existing = byUrl.get(cleanUrl);
      if (!existing) {
        byUrl.set(cleanUrl, {
          title: item.title || extractDomain(cleanUrl),
          url: cleanUrl,
          domain: item.domain || extractDomain(cleanUrl),
          snippet: item.snippet,
        });
      } else {
        byUrl.set(cleanUrl, {
          title:
            existing.title === existing.domain && item.title !== item.domain
              ? item.title
              : existing.title,
          url: cleanUrl,
          domain: existing.domain,
          snippet: existing.snippet || item.snippet,
        });
      }
    }
  }

  return Array.from(byUrl.values());
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 3500): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'MenxaChatBot/1.0',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function searchDuckDuckGoInstant(query: string): Promise<SearchSource[]> {
  interface DdgTopic {
    FirstURL?: string;
    Text?: string;
    Topics?: DdgTopic[];
  }
  interface DdgResponse {
    Heading?: string;
    AbstractText?: string;
    AbstractURL?: string;
    RelatedTopics?: DdgTopic[];
  }

  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const data = await fetchJsonWithTimeout<DdgResponse>(url);
  const sources: SearchSource[] = [];

  if (data.AbstractURL && data.AbstractURL.startsWith('http')) {
    sources.push({
      title: data.Heading || extractDomain(data.AbstractURL),
      url: data.AbstractURL,
      domain: extractDomain(data.AbstractURL),
      snippet: data.AbstractText ? data.AbstractText.slice(0, 220) : undefined,
    });
  }

  const flatTopics: DdgTopic[] = [];
  for (const t of data.RelatedTopics ?? []) {
    if (t.FirstURL) flatTopics.push(t);
    if (Array.isArray(t.Topics)) flatTopics.push(...t.Topics);
  }

  for (const topic of flatTopics.slice(0, 3)) {
    if (topic.FirstURL && topic.FirstURL.startsWith('http')) {
      const text = topic.Text || '';
      const dashIdx = text.indexOf(' - ');
      const title = dashIdx > 0 ? text.slice(0, dashIdx).trim() : text.slice(0, 70);
      sources.push({
        title: title || extractDomain(topic.FirstURL),
        url: topic.FirstURL,
        domain: extractDomain(topic.FirstURL),
        snippet: text.slice(0, 200),
      });
    }
  }

  return sources;
}

async function searchWikipedia(query: string): Promise<SearchSource[]> {
  interface WikiResponse {
    query?: {
      search?: Array<{
        title: string;
        snippet: string;
      }>;
    };
  }

  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=3&format=json`;
  const data = await fetchJsonWithTimeout<WikiResponse>(url);
  return (data.query?.search ?? []).map((item) => {
    const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(
      item.title.replace(/\s+/g, '_'),
    )}`;
    return {
      title: `${item.title} — Wikipedia`,
      url: pageUrl,
      domain: 'en.wikipedia.org',
      snippet: stripHtml(item.snippet).slice(0, 220),
    };
  });
}

async function searchHackerNews(query: string): Promise<SearchSource[]> {
  interface HnResponse {
    hits?: Array<{
      title?: string;
      url?: string;
      objectID: string;
    }>;
  }

  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&hitsPerPage=4&tags=story`;
  const data = await fetchJsonWithTimeout<HnResponse>(url);
  const results: SearchSource[] = [];

  for (const hit of data.hits ?? []) {
    const targetUrl =
      hit.url && hit.url.startsWith('http')
        ? hit.url
        : `https://news.ycombinator.com/item?id=${hit.objectID}`;
    if (!hit.title) continue;
    results.push({
      title: hit.title,
      url: targetUrl,
      domain: extractDomain(targetUrl),
    });
  }
  return results;
}

async function searchStackOverflow(query: string): Promise<SearchSource[]> {
  interface SoResponse {
    items?: Array<{
      title?: string;
      link?: string;
      is_answered?: boolean;
      score?: number;
    }>;
  }

  const url = `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=${encodeURIComponent(query)}&site=stackoverflow&pagesize=3`;
  const data = await fetchJsonWithTimeout<SoResponse>(url);
  return (data.items ?? [])
    .filter((item) => item.link && item.title)
    .slice(0, 2)
    .map((item) => ({
      title: stripHtml(item.title!),
      url: item.link!,
      domain: 'stackoverflow.com',
      snippet: item.is_answered ? `Answered Q&A (score ${item.score ?? 0})` : undefined,
    }));
}

export function shouldAutoSearch(rawQuery: string): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return false;
  if (/^\/search\b/i.test(trimmed)) return true;

  const lower = trimmed.toLowerCase();
  const casualGreetings = new Set([
    'hi',
    'hello',
    'hey',
    'yo',
    'ping',
    'test',
    'ok',
    'okay',
    'thanks',
    'thank you',
    'bye',
    'good morning',
    'good evening',
  ]);
  if (casualGreetings.has(lower)) return false;

  if (
    /\b(search|lookup|find|link|url|website|site|official|docs|documentation|news|latest|current|today|price|who|what|where|when|how|compare)\b/i.test(
      trimmed,
    )
  ) {
    return true;
  }

  return trimmed.split(/\s+/).length >= 4;
}

export async function searchWebLive(
  rawQuery: string,
  maxResults = 6,
): Promise<SearchSource[]> {
  const cleaned = rawQuery.replace(/^\/search\s*/i, '').trim();
  if (!cleaned) return [];

  const isTechQuery =
    /\b(api|code|sdk|react|node|python|typescript|javascript|telegram|bot|error|docker|sql|git|http|css|html|linux)\b/i.test(
      cleaned,
    );

  const tasks: Array<Promise<SearchSource[]>> = [
    searchDuckDuckGoInstant(cleaned),
    searchWikipedia(cleaned),
    searchHackerNews(cleaned),
  ];
  if (isTechQuery) {
    tasks.push(searchStackOverflow(cleaned));
  }

  const settled = await Promise.allSettled(tasks);
  const collected: SearchSource[][] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled' && res.value.length > 0) {
      collected.push(res.value);
    }
  }

  return mergeSources(...collected).slice(0, maxResults);
}
