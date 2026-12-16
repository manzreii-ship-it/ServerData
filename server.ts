import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import dns from 'node:dns/promises';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import * as cheerio from 'cheerio';

const PORT = 3000;
const USER_AGENT = 'Mozilla/5.0 (compatible; IndoDataCollector/1.0; +https://github.com/indodata-collector)';
const REQUEST_TIMEOUT_MS = 18000;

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

const NAMED_HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  ndash: '-',
  mdash: '-',
  hellip: '...',
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&([a-z]+);/gi, (full, name) => NAMED_HTML_ENTITIES[String(name).toLowerCase()] ?? full);
}

function cleanText(input: unknown): string {
  if (!input) return '';
  const decoded = decodeHtmlEntities(String(input));
  return decodeHtmlEntities(decoded.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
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
    redirect: 'follow',
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json, text/plain, */*',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    const label = res.status === 429 ? 'HTTP 429 (Rate Limit)' : `HTTP ${res.status}`;
    const err = new Error(`${label} dari ${new URL(url).hostname}`) as Error & { statusCode?: number };
    err.statusCode = res.status;
    throw err;
  }
  const data = await res.json();
  return { status: res.status, data };
}

async function fetchTextWithTimeout(url: string): Promise<string> {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8',
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    const label = res.status === 429 ? 'HTTP 429 (Rate Limit)' : `HTTP ${res.status}`;
    const err = new Error(`${label} dari ${new URL(url).hostname}`) as Error & { statusCode?: number };
    err.statusCode = res.status;
    throw err;
  }
  return await res.text();
}

function extractRssEntries(xmlText: string): Array<Record<string, unknown>> {
  try {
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
  } catch {
    // Fallback to tolerant cheerio XML parser if feed XML has malformed attributes or truncated tail
  }

  const $ = cheerio.load(xmlText, { xmlMode: true });
  const fallbackEntries: Array<Record<string, unknown>> = [];
  $('item').each((_idx, el) => {
    const node = $(el);
    const categories = node
      .find('category')
      .map((_i, c) => $(c).text().trim())
      .get()
      .filter(Boolean);
    fallbackEntries.push({
      title: node.find('title').first().text(),
      link: node.find('link').first().text(),
      guid: node.find('guid').first().text(),
      description: node.find('description').first().text(),
      'content:encoded': node.find('content\\:encoded').first().text(),
      pubDate: node.find('pubDate').first().text(),
      author: node.find('author').first().text() || node.find('dc\\:creator').first().text(),
      category: categories,
    });
  });
  if (fallbackEntries.length === 0) {
    $('entry').each((_idx, el) => {
      const node = $(el);
      const linkHref = node.find('link[rel="alternate"]').attr('href') || node.find('link').first().attr('href') || node.find('link').first().text();
      fallbackEntries.push({
        title: node.find('title').first().text(),
        link: linkHref,
        id: node.find('id').first().text(),
        summary: node.find('summary').first().text(),
        content: node.find('content').first().text(),
        published: node.find('published').first().text() || node.find('updated').first().text(),
        author: node.find('author > name').first().text() || node.find('author').first().text(),
      });
    });
  }
  return fallbackEntries;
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

interface RssCursorState {
  offset: number;
  lastGuid: string;
  lastUrl: string;
  seenGuids: string[];
}

function shortSig(value: string): string {
  return createHash('sha1').update(value).digest('hex').slice(0, 8);
}

function parseRssCursor(cursor: string): RssCursorState {
  if (!cursor || cursor === 'done' || cursor === 'error') {
    return { offset: 0, lastGuid: '', lastUrl: '', seenGuids: [] };
  }
  try {
    const parsed = JSON.parse(cursor) as Partial<RssCursorState>;
    if (parsed && typeof parsed === 'object') {
      return {
        offset: Number.isFinite(Number(parsed.offset)) ? Math.max(0, Number(parsed.offset)) : 0,
        lastGuid: typeof parsed.lastGuid === 'string' ? parsed.lastGuid : '',
        lastUrl: typeof parsed.lastUrl === 'string' ? parsed.lastUrl : '',
        seenGuids: Array.isArray(parsed.seenGuids) ? parsed.seenGuids.map(String).slice(-40) : [],
      };
    }
  } catch {
    // ignore malformed cursor
  }
  if (/^\d+$/.test(cursor)) {
    return { offset: Number(cursor), lastGuid: '', lastUrl: '', seenGuids: [] };
  }
  return { offset: 0, lastGuid: '', lastUrl: '', seenGuids: [] };
}

function serializeRssCursor(state: RssCursorState): string {
  const compactSeen = state.seenGuids.slice(-34).map((g) => (g.length > 10 ? shortSig(g) : g));
  const payload = {
    offset: state.offset,
    lastGuid: state.lastGuid.slice(0, 60),
    lastUrl: state.lastUrl.slice(0, 80),
    seenGuids: compactSeen,
  };
  let encoded = JSON.stringify(payload);
  while (encoded.length > 480 && payload.seenGuids.length > 0) {
    payload.seenGuids.shift();
    encoded = JSON.stringify(payload);
  }
  if (encoded.length > 480) {
    encoded = JSON.stringify({
      offset: payload.offset,
      lastGuid: payload.lastGuid.slice(0, 60),
      lastUrl: '',
      seenGuids: [],
    });
  }
  return encoded.slice(0, 500);
}

interface ApiCursorState {
  kwIdx: number;
  pos: number;
}

function parseApiCursor(cursor: string, defaultPos: number): ApiCursorState {
  if (!cursor || cursor === 'done' || cursor === 'error') {
    return { kwIdx: 0, pos: defaultPos };
  }
  try {
    const parsed = JSON.parse(cursor) as Partial<ApiCursorState>;
    if (parsed && typeof parsed === 'object' && ('kwIdx' in parsed || 'pos' in parsed)) {
      return {
        kwIdx: Math.max(0, Number(parsed.kwIdx) || 0),
        pos: Math.max(defaultPos, Number(parsed.pos) || defaultPos),
      };
    }
  } catch {
    // ignore legacy numeric cursor
  }
  if (/^\d+$/.test(cursor)) {
    return { kwIdx: 0, pos: Math.max(defaultPos, Number(cursor)) };
  }
  return { kwIdx: 0, pos: defaultPos };
}

function matchesKeyword(haystack: string, kw: string): boolean {
  if (!kw) return false;
  if (kw.length <= 4 && !kw.includes(' ')) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').test(haystack);
  }
  return haystack.includes(kw);
}

function extractCategoriesText(catField: unknown): string {
  if (!catField) return '';
  if (typeof catField === 'string') return catField;
  if (Array.isArray(catField)) {
    return catField.map((c) => extractCategoriesText(c)).filter(Boolean).join(' ');
  }
  if (typeof catField === 'object') {
    const obj = catField as Record<string, unknown>;
    return cleanText(obj['@_term'] || obj['#text'] || '');
  }
  return '';
}

const BROAD_NEWS_INDICATORS = new Set([
  '*',
  'all',
  'semua',
  'berita',
  'news',
  'terkini',
  'latest',
  'update',
  'headline',
  'indonesia',
  'nasional',
  'dunia',
  'world',
  'global',
]);

const NEWS_CONTEXT_STOPWORDS = new Set([
  'dan', 'atau', 'yang', 'di', 'ke', 'dari', 'untuk', 'pada', 'dalam', 'dengan',
  'the', 'and', 'or', 'in', 'on', 'of', 'for', 'to', 'with', 'about', 'amid',
]);

function isBroadNewsQuery(keywords: string[]): boolean {
  const clean = keywords.map((k) => k.trim().toLowerCase()).filter(Boolean);
  if (clean.length === 0) return true;
  if (clean.some((k) => BROAD_NEWS_INDICATORS.has(k))) return true;
  return clean.length >= 25;
}

function matchNewsContext(haystack: string, keywords: string[]): { matched: boolean; matchedKws: string[] } {
  const phrases: string[] = [];
  const tokens: string[] = [];
  const seenP = new Set<string>();
  const seenT = new Set<string>();

  for (const raw of keywords) {
    const clean = raw.trim().toLowerCase();
    if (!clean || clean === '*') continue;
    if (!seenP.has(clean)) {
      seenP.add(clean);
      phrases.push(clean);
    }
    const parts = clean.match(/[a-z0-9]{4,}/g) || [];
    for (const tok of parts) {
      if (!NEWS_CONTEXT_STOPWORDS.has(tok) && !seenT.has(tok)) {
        seenT.add(tok);
        tokens.push(tok);
      }
    }
  }

  if (isBroadNewsQuery(keywords)) {
    const hits = phrases.filter((p) => haystack.includes(p)).slice(0, 10);
    return { matched: true, matchedKws: hits };
  }
  if (phrases.length === 0 && tokens.length === 0) {
    return { matched: true, matchedKws: [] };
  }

  const matched = phrases.filter((p) => matchesKeyword(haystack, p));
  if (matched.length === 0) {
    for (const tok of tokens) {
      if (haystack.includes(tok)) {
        matched.push(tok);
      }
    }
  }
  return { matched: matched.length > 0, matchedKws: matched.slice(0, 10) };
}

function resolveItemUrl(rawLink: string, baseUrl: URL): string {
  if (!rawLink) return '';
  try {
    return new URL(decodeHtmlEntities(rawLink).trim(), baseUrl).toString();
  } catch {
    return rawLink.trim();
  }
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
}): Promise<{ items: ScrapedItem[]; nextCursor: string; exhausted: boolean; filteredOutCount: number }> {
  const parsedUrl = await validatePublicHttpUrl(params.url);
  if (params.respectRobotsTxt) {
    const allowed = await isAllowedByRobots(parsedUrl);
    if (!allowed) {
      throw new Error(`Dibatasi oleh robots.txt pada ${parsedUrl.hostname}`);
    }
  }

  const kwList = params.keywords.map((k) => k.trim()).filter((k) => k.length > 0 && k !== '*');
  const effectiveKeywords = kwList.length > 0 ? kwList : ['Indonesia', 'Ekonomi', 'Politik', 'Teknologi'];
  const kwLower = kwList.map((k) => k.toLowerCase());
  const limit = Math.min(Math.max(params.limit || 25, 1), 100);

  if (params.sourceType === 'RSS') {
    const xmlText = await fetchTextWithTimeout(parsedUrl.toString());
    const entries = extractRssEntries(xmlText);
    if (entries.length === 0) {
      return {
        items: [],
        nextCursor: serializeRssCursor({ offset: 0, lastGuid: '', lastUrl: '', seenGuids: [] }),
        exhausted: true,
        filteredOutCount: 0,
      };
    }

    const state = parseRssCursor(params.cursor);
    const offset = state.offset >= entries.length ? 0 : state.offset;
    const seenSet = new Set(state.seenGuids);
    const seenList = [...state.seenGuids];
    let lastGuid = state.lastGuid;
    let lastUrl = state.lastUrl;
    let filteredOutCount = 0;

    const items: ScrapedItem[] = [];
    const isIndoSource = /antara|tempo|republika|cnnindonesia|cnbcindonesia|detik|sindonews|okezone|viva|jpnn|liputan6|rri|kumparan|katadata|bbc indonesia|dw indonesia|mongabay|cifor|forestsnews|gl=id|hl=id|indonesia/i.test(
      `${params.name} ${params.url}`,
    );

    let idx = offset;
    while (idx < entries.length && items.length < limit) {
      const entry = entries[idx];
      idx += 1;

      const rawTitle = typeof entry.title === 'object' && entry.title ? (entry.title as Record<string, unknown>)['#text'] : entry.title;
      const title = cleanText(rawTitle);
      const link = resolveItemUrl(extractLinkValue(entry.link), parsedUrl);
      const rawId = typeof entry.id === 'object' && entry.id ? (entry.id as Record<string, unknown>)['#text'] : entry.id;
      const rawGuid = typeof entry.guid === 'object' && entry.guid ? (entry.guid as Record<string, unknown>)['#text'] : entry.guid;
      const guid = cleanText(rawGuid || rawId || link);
      if (!title || (!link && !guid)) continue;

      const sigGuid = guid ? shortSig(guid) : '';
      const sigLink = link ? shortSig(link) : '';
      if (
        (guid && (seenSet.has(guid) || seenSet.has(sigGuid))) ||
        (link && (seenSet.has(link) || seenSet.has(sigLink)))
      ) {
        continue;
      }

      const rawDesc = entry.description || entry.summary || entry['content:encoded'] || entry.content;
      const descText = cleanText(
        typeof rawDesc === 'object' && rawDesc ? (rawDesc as Record<string, unknown>)['#text'] : rawDesc,
      );
      const catsText = extractCategoriesText(entry.category);
      const pub = cleanText(entry.pubDate || entry.published || entry.updated || '');
      const rawAuthor = entry.author || entry['dc:creator'];
      const author = cleanText(
        typeof rawAuthor === 'object' && rawAuthor ? (rawAuthor as Record<string, unknown>).name || (rawAuthor as Record<string, unknown>)['#text'] : rawAuthor,
      );

      const hay = `${title} ${descText} ${catsText} ${link}`.toLowerCase();
      let matchedKws: string[] = [];
      if (params.category === 'NEWS') {
        const res = matchNewsContext(hay, kwList);
        if (!res.matched) {
          filteredOutCount += 1;
          continue;
        }
        matchedKws = res.matchedKws;
      } else {
        matchedKws = kwLower.filter((kw) => matchesKeyword(hay, kw));
        if (kwLower.length > 0 && matchedKws.length === 0) {
          filteredOutCount += 1;
          continue;
        }
      }

      const sigToken = sigGuid || sigLink;
      if (sigToken && !seenSet.has(sigToken)) {
        seenSet.add(sigToken);
        seenList.push(sigToken);
      }
      if (guid) lastGuid = guid;
      if (link) lastUrl = link;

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
        keywords: matchedKws.length > 0 ? matchedKws.slice(0, 10) : effectiveKeywords.slice(0, 5),
      });
    }

    const exhausted = idx >= entries.length;
    const nextCursor = serializeRssCursor({
      offset: exhausted ? 0 : idx,
      lastGuid,
      lastUrl,
      seenGuids: seenList,
    });
    return { items, nextCursor, exhausted, filteredOutCount };
  }

  if (params.sourceType === 'SITEMAP') {
    const xmlText = await fetchTextWithTimeout(parsedUrl.toString());
    const parsed = xmlParser.parse(xmlText) as Record<string, unknown>;
    const urlset = parsed.urlset as Record<string, unknown> | undefined;
    const rawUrls = urlset?.url ? (Array.isArray(urlset.url) ? urlset.url : [urlset.url]) : [];
    const items: ScrapedItem[] = [];
    let filteredOutCount = 0;

    for (const u of rawUrls.slice(0, Math.min(limit, 15))) {
      const rec = u as Record<string, unknown>;
      const loc = String(rec.loc || '').trim();
      const lastmod = String(rec.lastmod || '').trim();
      if (!loc) continue;
      if (kwLower.length > 0 && !kwLower.some((kw) => loc.toLowerCase().includes(kw.replace(/\s+/g, '-')) || loc.toLowerCase().includes(kw))) {
        filteredOutCount += 1;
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
    return { items, nextCursor: 'done', exhausted: true, filteredOutCount };
  }

  // API sources with keyword rotation cursor { kwIdx, pos }
  const lowerUrl = parsedUrl.toString().toLowerCase();

  if (lowerUrl.includes('api.crossref.org')) {
    const state = parseApiCursor(params.cursor, 0);
    const query = effectiveKeywords[state.kwIdx % effectiveKeywords.length];
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?query=${encodeURIComponent(query)}&rows=${limit}&offset=${state.pos}`;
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
    const nextKwIdx = rawItems.length < limit ? state.kwIdx + 1 : state.kwIdx;
    const nextPos = rawItems.length < limit ? 0 : state.pos + rawItems.length;
    const exhausted = nextKwIdx >= effectiveKeywords.length;
    return { items, nextCursor: JSON.stringify({ kwIdx: exhausted ? 0 : nextKwIdx, pos: nextPos }), exhausted, filteredOutCount: 0 };
  }

  if (lowerUrl.includes('api.openalex.org')) {
    const state = parseApiCursor(params.cursor, 1);
    const query = effectiveKeywords[state.kwIdx % effectiveKeywords.length];
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?search=${encodeURIComponent(query)}&per-page=${limit}&page=${state.pos}`;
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
    const nextKwIdx = rawItems.length < limit ? state.kwIdx + 1 : state.kwIdx;
    const nextPos = rawItems.length < limit ? 1 : state.pos + 1;
    const exhausted = nextKwIdx >= effectiveKeywords.length;
    return { items, nextCursor: JSON.stringify({ kwIdx: exhausted ? 0 : nextKwIdx, pos: nextPos }), exhausted, filteredOutCount: 0 };
  }

  if (lowerUrl.includes('doaj.org')) {
    const state = parseApiCursor(params.cursor, 1);
    const query = effectiveKeywords[state.kwIdx % effectiveKeywords.length];
    const base = parsedUrl.toString().replace(/\/+$/, '');
    const apiUrl = `${base}/${encodeURIComponent(query)}?page=${state.pos}&pageSize=${limit}`;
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
    const nextKwIdx = rawItems.length < limit ? state.kwIdx + 1 : state.kwIdx;
    const nextPos = rawItems.length < limit ? 1 : state.pos + 1;
    const exhausted = nextKwIdx >= effectiveKeywords.length;
    return { items, nextCursor: JSON.stringify({ kwIdx: exhausted ? 0 : nextKwIdx, pos: nextPos }), exhausted, filteredOutCount: 0 };
  }

  if (lowerUrl.includes('semanticscholar.org')) {
    const state = parseApiCursor(params.cursor, 0);
    const query = effectiveKeywords[state.kwIdx % effectiveKeywords.length];
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?query=${encodeURIComponent(query)}&offset=${state.pos}&limit=${limit}&fields=title,abstract,url,year,publicationDate,authors,externalIds`;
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
    const nextKwIdx = rawItems.length < limit ? state.kwIdx + 1 : state.kwIdx;
    const nextPos = rawItems.length < limit ? 0 : state.pos + rawItems.length;
    const exhausted = nextKwIdx >= effectiveKeywords.length;
    return { items, nextCursor: JSON.stringify({ kwIdx: exhausted ? 0 : nextKwIdx, pos: nextPos }), exhausted, filteredOutCount: 0 };
  }

  if (lowerUrl.includes('dev.to')) {
    const state = parseApiCursor(params.cursor, 1);
    const query = effectiveKeywords[state.kwIdx % effectiveKeywords.length];
    const tag = query.toLowerCase().split(/\s+/)[0].replace(/[^a-z0-9]/g, '');
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?per_page=${limit}&page=${state.pos}${tag ? `&tag=${encodeURIComponent(tag)}` : ''}`;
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
    const nextKwIdx = rawItems.length < limit ? state.kwIdx + 1 : state.kwIdx;
    const nextPos = rawItems.length < limit ? 1 : state.pos + 1;
    const exhausted = nextKwIdx >= effectiveKeywords.length;
    return { items, nextCursor: JSON.stringify({ kwIdx: exhausted ? 0 : nextKwIdx, pos: nextPos }), exhausted, filteredOutCount: 0 };
  }

  if (lowerUrl.includes('hn.algolia.com')) {
    const state = parseApiCursor(params.cursor, 0);
    const query = effectiveKeywords[state.kwIdx % effectiveKeywords.length];
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=${limit}&page=${state.pos}`;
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
    const nextKwIdx = hits.length < limit ? state.kwIdx + 1 : state.kwIdx;
    const nextPos = hits.length < limit ? 0 : state.pos + 1;
    const exhausted = nextKwIdx >= effectiveKeywords.length;
    return { items, nextCursor: JSON.stringify({ kwIdx: exhausted ? 0 : nextKwIdx, pos: nextPos }), exhausted, filteredOutCount: 0 };
  }

  if (lowerUrl.includes('wikipedia.org')) {
    const state = parseApiCursor(params.cursor, 0);
    const query = effectiveKeywords[state.kwIdx % effectiveKeywords.length];
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=${limit}&sroffset=${state.pos}`;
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
    const nextKwIdx = hits.length < limit ? state.kwIdx + 1 : state.kwIdx;
    const nextPos = hits.length < limit ? 0 : state.pos + hits.length;
    const exhausted = nextKwIdx >= effectiveKeywords.length;
    return { items, nextCursor: JSON.stringify({ kwIdx: exhausted ? 0 : nextKwIdx, pos: nextPos }), exhausted, filteredOutCount: 0 };
  }

  if (lowerUrl.includes('news.google.com/rss/search')) {
    const searchKeywords =
      kwList.length > 0
        ? kwList
        : ['Indonesia', 'Ekonomi Indonesia', 'Politik Indonesia', 'Teknologi', 'Pendidikan', 'Olahraga', 'Konflik'];
    const state = parseApiCursor(params.cursor, 1);
    const kwIdx = state.kwIdx % searchKeywords.length;
    const query = searchKeywords[kwIdx];
    const searchUrl = new URL(`https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=id&gl=ID&ceid=ID:id`);
    const xmlText = await fetchTextWithTimeout(searchUrl.toString());
    const entries = extractRssEntries(xmlText);
    const items: ScrapedItem[] = [];
    for (const entry of entries.slice(0, limit)) {
      const rawTitle = typeof entry.title === 'object' && entry.title ? (entry.title as Record<string, unknown>)['#text'] : entry.title;
      const title = cleanText(rawTitle);
      const link = resolveItemUrl(extractLinkValue(entry.link), searchUrl);
      const rawGuid = typeof entry.guid === 'object' && entry.guid ? (entry.guid as Record<string, unknown>)['#text'] : entry.guid;
      const guid = cleanText(rawGuid || link);
      if (!title || (!link && !guid)) continue;
      const rawDesc = entry.description || entry.summary;
      const descText = cleanText(typeof rawDesc === 'object' && rawDesc ? (rawDesc as Record<string, unknown>)['#text'] : rawDesc) || title;
      const pub = cleanText(entry.pubDate || entry.published || '');
      const author = cleanText(
        (entry.source && typeof entry.source === 'object' ? (entry.source as Record<string, unknown>)['#text'] : entry.source) ||
          entry.author ||
          params.name,
      );
      items.push({
        title,
        description: descText,
        content: descText,
        category: 'NEWS',
        sourceName: params.name,
        originalUrl: link,
        canonicalUrl: link,
        doi: '',
        guid,
        author,
        publishedAt: pub,
        language: 'id',
        keywords: [query],
      });
    }
    const nextKwIdx = kwIdx + 1;
    const exhausted = nextKwIdx >= searchKeywords.length;
    return {
      items,
      nextCursor: JSON.stringify({ kwIdx: exhausted ? 0 : nextKwIdx, pos: 1 }),
      exhausted,
      filteredOutCount: 0,
    };
  }

  if (lowerUrl.includes('/wp-json/wp/v2/posts')) {
    const state = parseApiCursor(params.cursor, 1);
    const perPage = Math.min(limit, 100);
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?per_page=${perPage}&page=${state.pos}`;
    const { data } = await fetchJsonWithTimeout(apiUrl);
    const rows = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
    const items: ScrapedItem[] = [];
    let filteredOutCount = 0;
    for (const row of rows) {
      const titleObj = row.title as Record<string, unknown> | undefined;
      const title = cleanText(titleObj?.rendered ?? row.title);
      const itemUrl = String(row.link || '').trim();
      if (!title || !itemUrl) continue;
      const excerptObj = row.excerpt as Record<string, unknown> | undefined;
      const contentObj = row.content as Record<string, unknown> | undefined;
      const excerpt = cleanText(excerptObj?.rendered ?? '');
      const body = cleanText(contentObj?.rendered ?? '') || excerpt || title;
      const guidObj = row.guid as Record<string, unknown> | undefined;
      const guid = cleanText(guidObj?.rendered ?? row.id ?? itemUrl);
      const hay = `${title} ${excerpt} ${body} ${itemUrl}`.toLowerCase();
      const kwMatch = matchNewsContext(hay, kwList);
      if (!kwMatch.matched) {
        filteredOutCount += 1;
        continue;
      }
      items.push({
        title,
        description: (excerpt || body).slice(0, 1500),
        content: body,
        category: 'NEWS',
        sourceName: params.name,
        originalUrl: itemUrl,
        canonicalUrl: itemUrl,
        doi: '',
        guid,
        author: params.name,
        publishedAt: String(row.date || ''),
        language: 'id',
        keywords: kwMatch.matchedKws.length > 0 ? kwMatch.matchedKws : effectiveKeywords.slice(0, 5),
      });
    }
    const exhausted = rows.length < perPage;
    return {
      items,
      nextCursor: JSON.stringify({ kwIdx: 0, pos: exhausted ? 1 : state.pos + 1 }),
      exhausted,
      filteredOutCount,
    };
  }

  if (lowerUrl.includes('api.gdeltproject.org')) {
    const state = parseApiCursor(params.cursor, 0);
    const chunk = effectiveKeywords.slice(state.kwIdx, state.kwIdx + 4);
    if (chunk.length === 0) {
      return { items: [], nextCursor: JSON.stringify({ kwIdx: 0, pos: 0 }), exhausted: true, filteredOutCount: 0 };
    }
    const queryExpr = `(${chunk.map((k) => (k.includes(' ') ? `"${k}"` : k)).join(' OR ')})`;
    const apiUrl = `${parsedUrl.origin}${parsedUrl.pathname}?query=${encodeURIComponent(queryExpr)}&mode=ArtList&maxrecords=${limit}&format=json&sort=DateDesc`;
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
        keywords: chunk,
      });
    }
    const nextKwIdx = state.kwIdx + 4;
    const exhausted = nextKwIdx >= effectiveKeywords.length;
    return {
      items,
      nextCursor: JSON.stringify({ kwIdx: exhausted ? 0 : nextKwIdx, pos: 0 }),
      exhausted,
      filteredOutCount: 0,
    };
  }

  return { items: [], nextCursor: 'done', exhausted: true, filteredOutCount: 0 };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'indodata-collector' });
  });

  app.post('/api/scrape/batch', async (req, res) => {
    const startedAt = performance.now();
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

      const keywords = Array.isArray(body.keywords) ? body.keywords.map(String).slice(0, 40) : ['world'];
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

      res.json({
        ...result,
        elapsedMs: Math.round(performance.now() - startedAt),
      });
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
        filteredOutCount: 0,
        elapsedMs: Math.round(performance.now() - startedAt),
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
