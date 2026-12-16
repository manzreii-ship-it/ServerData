import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import dns from 'node:dns/promises';
import net from 'node:net';
import { XMLParser } from 'fast-xml-parser';
import * as cheerio from 'cheerio';

const PORT = 3000;
const USER_AGENT = 'IndoDataCollector/1.0 (+https://github.com/indodata-collector; research-crawler)';
const REQUEST_TIMEOUT_MS = 15000;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  trimValues: true,
});

function isPrivateOrLoopbackIp(ip: string): boolean {
  if (!ip) return true;
  const clean = ip.replace(/^::ffff:/i, '');
  if (clean === '::1' || clean === '::') return true;
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  const lower = clean.toLowerCase();
  return lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80');
}

async function validatePublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL sumber tidak valid.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Hanya protokol HTTP/HTTPS yang diizinkan.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname === 'metadata.google.internal' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Akses ke alamat lokal atau internal ditolak.');
  }
  if (net.isIP(hostname) && isPrivateOrLoopbackIp(hostname)) {
    throw new Error('Alamat IP privat atau loopback tidak diizinkan.');
  }
  try {
    const resolved = await dns.lookup(hostname, { all: true });
    for (const addr of resolved) {
      if (isPrivateOrLoopbackIp(addr.address)) {
        throw new Error('Host tujuan mengarah ke IP privat atau loopback.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('IP privat')) {
      throw err;
    }
  }
  return parsed;
}

const robotsCache = new Map<string, { disallowPaths: string[]; fetchedAt: number }>();

async function isAllowedByRobots(targetUrl: URL): Promise<boolean> {
  const origin = `${targetUrl.protocol}//${targetUrl.host}`;
  const cached = robotsCache.get(origin);
  const now = Date.now();

  let disallowPaths: string[] = [];
  if (cached && now - cached.fetchedAt < 3600_000) {
    disallowPaths = cached.disallowPaths;
  } else {
    try {
      const robotsUrl = new URL('/robots.txt', origin);
      const res = await fetch(robotsUrl.toString(), {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const text = await res.text();
        let activeForAll = false;
        for (const rawLine of text.split(/\r?\n/)) {
          const line = rawLine.split('#')[0].trim();
          if (!line) continue;
          const [keyPart, ...valParts] = line.split(':');
          const key = (keyPart || '').trim().toLowerCase();
          const val = valParts.join(':').trim();
          if (key === 'user-agent') {
            activeForAll = val === '*' || val.toLowerCase().includes('indodatacollector');
          } else if (activeForAll && key === 'disallow' && val) {
            disallowPaths.push(val);
          }
        }
      }
    } catch {
      disallowPaths = [];
    }
    robotsCache.set(origin, { disallowPaths, fetchedAt: now });
  }

  const reqPath = targetUrl.pathname || '/';
  return !disallowPaths.some((rule) => rule !== '' && (rule === '/' || reqPath.startsWith(rule)));
}

function cleanText(input: unknown): string {
  if (!input) return '';
  return String(input).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function reconstructOpenAlexAbstract(inverted?: Record<string, number[]>): string {
  if (!inverted) return '';
  const words: Array<[number, string]> = [];
  for (const [word, positions] of Object.entries(inverted)) {
    for (const pos of positions) {
      words.push([pos, word]);
    }
  }
  words.sort((a, b) => a[0] - b[0]);
  return words.map((w) => w[1]).join(' ');
}

interface ScrapedItem {
  title: string;
  description: string;
  content: string;
  category: 'ARTICLE' | 'JOURNAL' | 'NEWS';
  sourceName: string;
  originalUrl: string;
  canonicalUrl: string;
  doi: string;
  guid: string;
  author: string;
  publishedAt: string;
  language: string;
  keywords: string[];
}

async function fetchJsonWithTimeout(url: string): Promise<{ status: number; data: unknown }> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json, text/plain, */*',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} dari ${new URL(url).hostname}`) as Error & { statusCode?: number };
    err.statusCode = res.status;
    throw err;
  }
  const data = await res.json();
  return { status: res.status, data };
}

async function fetchTextWithTimeout(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} dari ${new URL(url).hostname}`) as Error & { statusCode?: number };
    err.statusCode = res.status;
    throw err;
  }
  return await res.text();
}

function extractRssEntries(xmlText: string): Array<Record<string, unknown>> {
  const parsed = xmlParser.parse(xmlText) as Record<string, unknown>;
  const rss = parsed.rss as Record<string, unknown> | undefined;
  const channel = rss?.channel as Record<string, unknown> | undefined;
  if (channel?.item) {
    return Array.isArray(channel.item) ? channel.item : [channel.item as Record<string, unknown>];
  }
  const feed = parsed.feed as Record<string, unknown> | undefined;
  if (feed?.entry) {
    return Array.isArray(feed.entry) ? feed.entry : [feed.entry as Record<string, unknown>];
  }
  return [];
}

function extractLinkValue(linkField: unknown): string {
  if (!linkField) return '';
  if (typeof linkField === 'string') return linkField.trim();
  if (Array.isArray(linkField)) {
    const alt = linkField.find((l) => typeof l === 'object' && l && (l as Record<string, unknown>)['@_rel'] === 'alternate') || linkField[0];
    return extractLinkValue(alt);
  }
  if (typeof linkField === 'object') {
    const obj = linkField as Record<string, unknown>;
    return String(obj['@_href'] || obj['#text'] || '').trim();
  }
  return '';
}

async function scrapeSource(params: {
  name: string;
  category: 'ARTICLE' | 'JOURNAL' | 'NEWS';
  sourceType: 'API' | 'RSS' | 'SITEMAP' | 'ARCHIVE';
  url: string;
  keywords: string[];
  cursor: string;
  limit: number;
  respectRobotsTxt: boolean;
}): Promise<{ items: ScrapedItem[]; nextCursor: string; exhausted: boolean }> {
  const parsedUrl = await validatePublicHttpUrl(params.url);
  if (params.respectRobotsTxt) {
    const allowed = await isAllowedByRobots(parsedUrl);
    if (!allowed) {
      throw new Error(`Dibatasi oleh robots.txt pada ${parsedUrl.hostname}`);
    }
  }

  const query = params.keywords[0] || 'world';
  const kwLower = params.keywords.map((k) => k.toLowerCase()).filter(Boolean);
  const limit = Math.min(Math.max(params.limit || 25, 1), 50);

  if (params.sourceType === 'RSS') {
    const xmlText = await fetchTextWithTimeout(parsedUrl.toString());
    const entries = extractRssEntries(xmlText);
    const items: ScrapedItem[] = [];
    const isIndoSource = /antara|tempo|republika|cnnindonesia|kompas|detik/i.test(params.name + params.url);

    for (const entry of entries) {
      const rawTitle = typeof entry.title === 'object' && entry.title ? (entry.title as Record<string, unknown>)['#text'] : entry.title;
      const title = cleanText(rawTitle);
      const link = extractLinkValue(entry.link);
      const rawId = typeof entry.id === 'object' && entry.id ? (entry.id as Record<string, unknown>)['#text'] : entry.id;
      const rawGuid = typeof entry.guid === 'object' && entry.guid ? (entry.guid as Record<string, unknown>)['#text'] : entry.guid;
      const guid = cleanText(rawGuid || rawId || link);
      const rawDesc = entry.description || entry.summary || entry.content;
      const descText = cleanText(
        typeof rawDesc === 'object' && rawDesc ? (rawDesc as Record<string, unknown>)['#text'] : rawDesc,
      );
      const pub = cleanText(entry.pubDate || entry.published || entry.updated || '');
      const rawAuthor = entry.author || entry['dc:creator'];
      const author = cleanText(
        typeof rawAuthor === 'object' && rawAuthor ? (rawAuthor as Record<string, unknown>).name || (rawAuthor as Record<string, unknown>)['#text'] : rawAuthor,
      );

      if (!title || (!link && !guid)) continue;
      if (kwLower.length > 0) {
        const hay = `${title} ${descText}`.toLowerCase();
        if (!kwLower.some((kw) => hay.includes(kw))) continue;
      }

      items.push({
        title,
        description: descText || title,
        content: descText || title,
        category: params.category,
        sourceName: params.name,
        originalUrl: link,
        canonicalUrl: link,
        doi: '',
        guid,
        author,
        publishedAt: pub,
        language: isIndoSource ? 'id' : 'en',
        keywords: kwLower.filter((k) => `${title} ${descText}`.toLowerCase().includes(k)).slice(0, 10),
      });
      if (items.length >= limit) break;
    }
    return { items, nextCursor: 'done', exhausted: true };
  }

  if (params.sourceType === 'SITEMAP') {
    const xmlText = await fetchTextWithTimeout(parsedUrl.toString());
    const parsed = xmlParser.parse(xmlText) as Record<string, unknown>;
    const urlset = parsed.urlset as Record<string, unknown> | undefined;
    const rawUrls = urlset?.url ? (Array.isArray(urlset.url) ? urlset.url : [urlset.url]) : [];
    const items: ScrapedItem[] = [];

    for (const u of rawUrls.slice(0, Math.min(limit, 15))) {
      const rec = u as Record<string, unknown>;
      const loc = String(rec.loc || '').trim();
      const lastmod = String(rec.lastmod || '').trim();
      if (!loc) continue;
      if (kwLower.length > 0 && !kwLower.some((kw) => loc.toLowerCase().includes(kw.replace(/\s+/g, '-')) || loc.toLowerCase().includes(kw))) {
        continue;
      }
      try {
        const pageUrl = await validatePublicHttpUrl(loc);
        const html = await fetchTextWithTimeout(pageUrl.toString());
        const $ = cheerio.load(html);
        const title = cleanText($('h1').first().text() || $('title').first().text());
        const desc = cleanText($('meta[name="description"]').attr('content') || '');
        const canonical = ($('link[rel="canonical"]').attr('href') || loc).trim();
        const body = cleanText($('p').slice(0, 6).text()) || desc || title;
        if (!title) continue;
        items.push({
          title,
          description: desc || body.slice(0, 400),
          content: body,
          category: params.category,
          sourceName: params.name,
          originalUrl: loc,
          canonicalUrl: canonical,
          doi: '',
          guid: loc,
          author: '',
          publishedAt: lastmod,
          language: 'en',
          keywords: params.keywords.slice(0, 8),
        });
      } catch {
        continue;
      }
    }
    return { items, nextCursor: 'done', exhausted: true };
  }

  // API sources
  const lowerUrl = parsedUrl.toString().toLowerCase();

  if (lowerUrl.includes('api.crossref.org')) {
    const offset = /^\d+$/.test(params.cursor) ? Number(params.cursor) : 0;
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?query=${encodeURIComponent(query)}&rows=${limit}&offset=${offset}`;
    const { data } = await fetchJsonWithTimeout(apiUrl);
    const msg = (data as Record<string, unknown>).message as Record<string, unknown> | undefined;
    const rawItems = Array.isArray(msg?.items) ? (msg.items as Array<Record<string, unknown>>) : [];
    const items: ScrapedItem[] = [];
    for (const row of rawItems) {
      const titles = Array.isArray(row.title) ? row.title : [];
      const title = cleanText(titles[0]);
      if (!title) continue;
      const doi = String(row.DOI || '').trim();
      const itemUrl = String(row.URL || (doi ? `https://doi.org/${doi}` : '')).trim();
      const authors = Array.isArray(row.author)
        ? row.author
            .slice(0, 5)
            .map((a) => cleanText(`${(a as Record<string, unknown>).given || ''} ${(a as Record<string, unknown>).family || ''}`))
            .filter(Boolean)
            .join(', ')
        : '';
      const issued = row.issued as Record<string, unknown> | undefined;
      const dateParts = Array.isArray(issued?.['date-parts']) ? (issued['date-parts'] as unknown[][])[0] : [];
      const pubDate = Array.isArray(dateParts) ? dateParts.slice(0, 3).map((p) => String(p).padStart(2, '0')).join('-') : '';
      const abstract = cleanText(row.abstract) || `Crossref scholarly record: ${title}`;

      items.push({
        title,
        description: abstract.slice(0, 1500),
        content: abstract,
        category: 'JOURNAL',
        sourceName: params.name,
        originalUrl: itemUrl,
        canonicalUrl: itemUrl,
        doi,
        guid: doi || itemUrl,
        author: authors,
        publishedAt: pubDate,
        language: String(row.language || 'en').slice(0, 10),
        keywords: Array.isArray(row.subject) ? row.subject.slice(0, 8).map(String) : [query],
      });
    }
    return { items, nextCursor: String(offset + rawItems.length), exhausted: rawItems.length === 0 };
  }

  if (lowerUrl.includes('api.openalex.org')) {
    const page = /^\d+$/.test(params.cursor) ? Number(params.cursor) : 1;
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?search=${encodeURIComponent(query)}&per-page=${limit}&page=${page}`;
    const { data } = await fetchJsonWithTimeout(apiUrl);
    const rawItems = Array.isArray((data as Record<string, unknown>).results)
      ? ((data as Record<string, unknown>).results as Array<Record<string, unknown>>)
      : [];
    const items: ScrapedItem[] = [];
    for (const row of rawItems) {
      const title = cleanText(row.title);
      if (!title) continue;
      const doiUrl = String(row.doi || '').trim();
      const doi = doiUrl.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
      const itemUrl = doiUrl || String(row.id || '').trim();
      const abstract =
        reconstructOpenAlexAbstract(row.abstract_inverted_index as Record<string, number[]> | undefined) ||
        `OpenAlex research record: ${title}`;
      const authors = Array.isArray(row.authorships)
        ? row.authorships
            .slice(0, 5)
            .map((a) => cleanText(((a as Record<string, unknown>).author as Record<string, unknown> | undefined)?.display_name))
            .filter(Boolean)
            .join(', ')
        : '';
      items.push({
        title,
        description: abstract.slice(0, 1500),
        content: abstract,
        category: 'JOURNAL',
        sourceName: params.name,
        originalUrl: itemUrl,
        canonicalUrl: itemUrl,
        doi,
        guid: String(row.id || doi || itemUrl),
        author: authors,
        publishedAt: String(row.publication_date || row.publication_year || ''),
        language: String(row.language || 'en').slice(0, 10),
        keywords: Array.isArray(row.concepts)
          ? row.concepts
              .slice(0, 8)
              .map((c) => cleanText((c as Record<string, unknown>).display_name))
              .filter(Boolean)
          : [query],
      });
    }
    return { items, nextCursor: String(page + 1), exhausted: rawItems.length === 0 };
  }

  if (lowerUrl.includes('doaj.org')) {
    const page = /^\d+$/.test(params.cursor) ? Number(params.cursor) : 1;
    const base = parsedUrl.toString().replace(/\/+$/, '');
    const apiUrl = `${base}/${encodeURIComponent(query)}?page=${page}&pageSize=${limit}`;
    const { data } = await fetchJsonWithTimeout(apiUrl);
    const rawItems = Array.isArray((data as Record<string, unknown>).results)
      ? ((data as Record<string, unknown>).results as Array<Record<string, unknown>>)
      : [];
    const items: ScrapedItem[] = [];
    for (const row of rawItems) {
      const bib = (row.bibjson as Record<string, unknown>) || {};
      const title = cleanText(bib.title);
      if (!title) continue;
      const identifiers = Array.isArray(bib.identifier) ? (bib.identifier as Array<Record<string, unknown>>) : [];
      const doi = String(identifiers.find((i) => i.type === 'doi')?.id || '').trim();
      const links = Array.isArray(bib.link) ? (bib.link as Array<Record<string, unknown>>) : [];
      const itemUrl = String(links[0]?.url || (doi ? `https://doi.org/${doi}` : '')).trim();
      const abstract = cleanText(bib.abstract) || title;
      const authors = Array.isArray(bib.author)
        ? bib.author
            .slice(0, 5)
            .map((a) => cleanText((a as Record<string, unknown>).name))
            .filter(Boolean)
            .join(', ')
        : '';
      items.push({
        title,
        description: abstract.slice(0, 1500),
        content: abstract,
        category: 'JOURNAL',
        sourceName: params.name,
        originalUrl: itemUrl,
        canonicalUrl: itemUrl,
        doi,
        guid: String(row.id || doi || itemUrl),
        author: authors,
        publishedAt: String(bib.year || ''),
        language: 'en',
        keywords: Array.isArray(bib.keywords) ? bib.keywords.slice(0, 8).map(String) : [query],
      });
    }
    return { items, nextCursor: String(page + 1), exhausted: rawItems.length === 0 };
  }

  if (lowerUrl.includes('semanticscholar.org')) {
    const offset = /^\d+$/.test(params.cursor) ? Number(params.cursor) : 0;
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?query=${encodeURIComponent(query)}&offset=${offset}&limit=${limit}&fields=title,abstract,url,year,publicationDate,authors,externalIds`;
    const { data } = await fetchJsonWithTimeout(apiUrl);
    const rawItems = Array.isArray((data as Record<string, unknown>).data)
      ? ((data as Record<string, unknown>).data as Array<Record<string, unknown>>)
      : [];
    const items: ScrapedItem[] = [];
    for (const row of rawItems) {
      const title = cleanText(row.title);
      if (!title) continue;
      const ext = (row.externalIds as Record<string, unknown>) || {};
      const doi = String(ext.DOI || '').trim();
      const itemUrl = String(row.url || (doi ? `https://doi.org/${doi}` : '')).trim();
      const abstract = cleanText(row.abstract) || `Semantic Scholar record: ${title}`;
      const authors = Array.isArray(row.authors)
        ? row.authors
            .slice(0, 5)
            .map((a) => cleanText((a as Record<string, unknown>).name))
            .filter(Boolean)
            .join(', ')
        : '';
      items.push({
        title,
        description: abstract.slice(0, 1500),
        content: abstract,
        category: 'JOURNAL',
        sourceName: params.name,
        originalUrl: itemUrl,
        canonicalUrl: itemUrl,
        doi,
        guid: String(row.paperId || doi || itemUrl),
        author: authors,
        publishedAt: String(row.publicationDate || row.year || ''),
        language: 'en',
        keywords: [query],
      });
    }
    return { items, nextCursor: String(offset + rawItems.length), exhausted: rawItems.length === 0 };
  }

  if (lowerUrl.includes('dev.to')) {
    const page = /^\d+$/.test(params.cursor) ? Number(params.cursor) : 1;
    const tag = query.toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9]/g, '');
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?per_page=${limit}&page=${page}${tag ? `&tag=${encodeURIComponent(tag)}` : ''}`;
    const { data } = await fetchJsonWithTimeout(apiUrl);
    const rawItems = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
    const items: ScrapedItem[] = rawItems.map((row) => ({
      title: cleanText(row.title),
      description: cleanText(row.description) || cleanText(row.title),
      content: cleanText(row.description) || cleanText(row.title),
      category: 'ARTICLE',
      sourceName: params.name,
      originalUrl: String(row.url || ''),
      canonicalUrl: String(row.canonical_url || row.url || ''),
      doi: '',
      guid: String(row.id || row.url || ''),
      author: cleanText((row.user as Record<string, unknown> | undefined)?.name),
      publishedAt: String(row.published_at || ''),
      language: 'en',
      keywords: Array.isArray(row.tag_list) ? row.tag_list.slice(0, 8).map(String) : [query],
    }));
    return { items, nextCursor: String(page + 1), exhausted: rawItems.length === 0 };
  }

  if (lowerUrl.includes('hn.algolia.com')) {
    const page = /^\d+$/.test(params.cursor) ? Number(params.cursor) : 0;
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=${limit}&page=${page}`;
    const { data } = await fetchJsonWithTimeout(apiUrl);
    const hits = Array.isArray((data as Record<string, unknown>).hits)
      ? ((data as Record<string, unknown>).hits as Array<Record<string, unknown>>)
      : [];
    const items: ScrapedItem[] = [];
    for (const hit of hits) {
      const title = cleanText(hit.title);
      if (!title) continue;
      const itemUrl = String(hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`);
      items.push({
        title,
        description: cleanText(hit.story_text) || title,
        content: cleanText(hit.story_text) || title,
        category: 'ARTICLE',
        sourceName: params.name,
        originalUrl: itemUrl,
        canonicalUrl: itemUrl,
        doi: '',
        guid: String(hit.objectID || itemUrl),
        author: cleanText(hit.author),
        publishedAt: String(hit.created_at || ''),
        language: 'en',
        keywords: [query],
      });
    }
    return { items, nextCursor: String(page + 1), exhausted: hits.length === 0 };
  }

  if (lowerUrl.includes('wikipedia.org')) {
    const offset = /^\d+$/.test(params.cursor) ? Number(params.cursor) : 0;
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=${limit}&sroffset=${offset}`;
    const { data } = await fetchJsonWithTimeout(apiUrl);
    const queryObj = (data as Record<string, unknown>).query as Record<string, unknown> | undefined;
    const hits = Array.isArray(queryObj?.search) ? (queryObj.search as Array<Record<string, unknown>>) : [];
    const items: ScrapedItem[] = hits.map((it) => {
      const wikiUrl = `https://en.wikipedia.org/?curid=${it.pageid}`;
      const snippet = cleanText(it.snippet);
      return {
        title: cleanText(it.title),
        description: snippet || cleanText(it.title),
        content: snippet || cleanText(it.title),
        category: 'ARTICLE',
        sourceName: params.name,
        originalUrl: wikiUrl,
        canonicalUrl: wikiUrl,
        doi: '',
        guid: String(it.pageid || wikiUrl),
        author: 'Wikipedia Contributors',
        publishedAt: String(it.timestamp || ''),
        language: 'en',
        keywords: [query],
      };
    });
    return { items, nextCursor: String(offset + hits.length), exhausted: hits.length === 0 };
  }

  if (lowerUrl.includes('api.gdeltproject.org')) {
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?query=${encodeURIComponent(query)}&mode=ArtList&maxrecords=${limit}&format=json&sort=DateDesc`;
    const { data } = await fetchJsonWithTimeout(apiUrl);
    const articles = Array.isArray((data as Record<string, unknown>).articles)
      ? ((data as Record<string, unknown>).articles as Array<Record<string, unknown>>)
      : [];
    const items: ScrapedItem[] = [];
    for (const row of articles) {
      const title = cleanText(row.title);
      const itemUrl = String(row.url || '').trim();
      if (!title || !itemUrl) continue;
      items.push({
        title,
        description: `${cleanText(row.domain)} — ${title}`,
        content: `${title} (${cleanText(row.domain)})`,
        category: 'NEWS',
        sourceName: params.name,
        originalUrl: itemUrl,
        canonicalUrl: itemUrl,
        doi: '',
        guid: itemUrl,
        author: cleanText(row.domain),
        publishedAt: String(row.seendate || '').slice(0, 10),
        language: String(row.language || 'en').toLowerCase().slice(0, 10),
        keywords: [query],
      });
    }
    return { items, nextCursor: 'done', exhausted: true };
  }

  return { items: [], nextCursor: 'done', exhausted: true };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'indodata-collector' });
  });

  app.post('/api/scrape/batch', async (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const source = body.source as Record<string, unknown> | undefined;
      if (!source || typeof source.url !== 'string' || typeof source.name !== 'string') {
        res.status(400).json({ error: 'Konfigurasi sumber tidak lengkap.' });
        return;
      }

      const category = String(source.category || 'ARTICLE').toUpperCase();
      const sourceType = String(source.sourceType || 'RSS').toUpperCase();
      if (!['ARTICLE', 'JOURNAL', 'NEWS'].includes(category)) {
        res.status(400).json({ error: 'Kategori sumber tidak valid.' });
        return;
      }
      if (!['API', 'RSS', 'SITEMAP', 'ARCHIVE'].includes(sourceType)) {
        res.status(400).json({ error: 'Jenis sumber tidak valid.' });
        return;
      }

      const keywords = Array.isArray(body.keywords) ? body.keywords.map(String).slice(0, 15) : ['world'];
      const cursor = typeof body.cursor === 'string' ? body.cursor : '';
      const limit = typeof body.limit === 'number' ? body.limit : 25;
      const respectRobotsTxt = body.respectRobotsTxt !== false;

      const result = await scrapeSource({
        name: source.name,
        category: category as 'ARTICLE' | 'JOURNAL' | 'NEWS',
        sourceType: sourceType as 'API' | 'RSS' | 'SITEMAP' | 'ARCHIVE',
        url: source.url,
        keywords,
        cursor,
        limit,
        respectRobotsTxt,
      });

      res.json(result);
    } catch (error) {
      const statusCode =
        typeof (error as { statusCode?: number }).statusCode === 'number'
          ? (error as { statusCode: number }).statusCode
          : 502;
      const message = error instanceof Error ? error.message : 'Gagal mengambil data dari sumber.';
      res.status(200).json({
        items: [],
        nextCursor: 'error',
        exhausted: true,
        sourceError: {
          message,
          statusCode,
        },
      });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`INDODATA COLLECTOR listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
