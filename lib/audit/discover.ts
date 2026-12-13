import { SiteFetchError } from '../security/site-fetch-error';
import { safeFetchText } from '../security/safe-fetch';


import {
  EXCLUSION_LABELS,
  MAX_PAGES,
  type Discovery,
  type DiscoverySource,
  type ExcludedPage,
  type ExclusionReason,
} from './discovery-types';

export { EXCLUSION_LABELS, MAX_PAGES, SOURCE_LABELS } from './discovery-types';
export type { Discovery, DiscoverySource, ExcludedPage, ExclusionReason } from './discovery-types';

/**
 * Finding the pages worth auditing on a site.
 *
 * One serverless request cannot crawl ten pages: fetching and scoring them
 * takes longer than the function is allowed to run. So discovery is its own
 * small step that only reads text (a sitemap, robots.txt, or the homepage's
 * own links) and returns a short, ranked list. The browser then audits each
 * page through /api/audit, a few at a time.
 *
 * The list is capped on purpose. A site with 5,000 URLs is not "audited" by
 * reading ten of them, so the report says which pages were read and why the
 * others were left out instead of implying it covered everything.
 */


/** Cap on child sitemaps followed from a sitemap index. */
const MAX_CHILD_SITEMAPS = 3;
/** Cap on <loc> entries read from one document, so a huge sitemap cannot bloat memory. */
const MAX_LOCS = 2000;
/** Cap on homepage links considered before normalising. */
const MAX_HOMEPAGE_LINKS = 400;
/** Per-request deadline for a discovery fetch. Shorter than an audit: these are small text files. */
const DISCOVERY_TIMEOUT_MS = 5000;

export type DiscoverDeps = {
  /** Reads a URL as text. Injected by tests; production uses safeFetchText. */
  fetchText?: (url: string) => Promise<{ text: string; finalUrl: string }>;
};

const MAX_EXCLUDED_LISTED = 40;

/** Paths that are never worth auditing: nothing to score, or behind a sign-in. */
const BLOCKED_PATH = /(^|\/)(wp-admin|wp-login\.php|wp-json|admin|login|signin|sign-in|logout|account|cart|checkout|basket|search|feed|rss|cdn-cgi|api)(\/|$)/i;
/** Extensions that are not HTML documents. */
const NOT_A_PAGE_EXTENSION =
  /\.(pdf|zip|rar|7z|gz|tar|jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|mp4|m4v|mov|avi|webm|mp3|wav|ogg|flac|css|js|mjs|json|xml|txt|csv|xlsx?|docx?|pptx?|woff2?|ttf|eot|rss|atom|ics|apk|dmg|exe)$/i;

const defaultFetchText = async (url: string) => {
  const { text, finalUrl } = await safeFetchText(url, {
    // Sitemaps come back as application/xml, text/xml, and sometimes as
    // text/plain from a static host. The homepage is text/html. Anything else
    // is not a document discovery can read.
    acceptContentTypes: ['text/html', 'xml', 'text/plain'],
    expectedLabel: 'a sitemap, robots.txt or an HTML page',
    timeoutMs: DISCOVERY_TIMEOUT_MS,
  });
  return { text, finalUrl };
};

function siteKeyOf(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

function parseInput(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(String(rawUrl).trim());
  } catch {
    throw new SiteFetchError('invalid_url', "That doesn't look like a valid public http(s) URL.");
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SiteFetchError('invalid_url', "That doesn't look like a valid public http(s) URL.");
  }
  return url;
}

/**
 * Where to look for a sitemap. A site audited at example.com/blog most likely
 * keeps its sitemap under /blog, so that is tried before the site root.
 */
export function sitemapCandidates(input: URL): string[] {
  const candidates: string[] = [];
  const path = input.pathname.replace(/\/+$/, '');
  if (path && path !== '') {
    candidates.push(`${input.origin}${path}/sitemap.xml`);
  }
  candidates.push(`${input.origin}/sitemap.xml`);
  return Array.from(new Set(candidates));
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[entity.toLowerCase()] ?? match;
  });
}

export type ParsedSitemap = { kind: 'urlset' | 'index' | 'unknown'; locations: string[] };

/**
 * Reads the <loc> values out of a sitemap or sitemap index.
 *
 * A small scanner, not a full XML parser: sitemap documents are machine
 * written and flat, and pulling in an XML dependency for two element types
 * would be more code than this. It handles a namespace prefix (<sm:loc>),
 * CDATA, XML entities, and junk input without throwing. It does not handle
 * DTDs or entity expansion beyond the handful of named entities below, which
 * is the point: no entity expansion means no entity-expansion attack.
 */
export function parseSitemap(text: string): ParsedSitemap {
  const lowered = text.slice(0, 4000).toLowerCase();
  const locations = extractLocs(text).slice(0, MAX_LOCS);

  let kind: ParsedSitemap['kind'] = 'unknown';
  if (lowered.includes('<sitemapindex') || /<[a-z0-9]+:sitemapindex/.test(lowered)) {
    kind = 'index';
  } else if (lowered.includes('<urlset') || /<[a-z0-9]+:urlset/.test(lowered)) {
    kind = 'urlset';
  } else if (locations.length > 0) {
    // No root element in the first 4 KB: fall back to what the entries look
    // like. A list of .xml documents is an index; anything else is a urlset.
    kind = locations.every((loc) => /\.xml(\?|$)/i.test(loc)) ? 'index' : 'urlset';
  }

  return { kind, locations };
}

function extractLocs(text: string): string[] {
  const pattern = /<(?:[a-z0-9]+:)?loc\b[^>]*>([\s\S]*?)<\/(?:[a-z0-9]+:)?loc>/gi;
  const found: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const value = decodeEntities(
      match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim(),
    ).trim();
    if (value) found.push(value);
    if (found.length >= MAX_LOCS) break;
  }
  return found;
}

/** Sitemap URLs declared in a robots.txt. */
export function sitemapsInRobots(text: string): string[] {
  const found: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*sitemap\s*:\s*(\S+)\s*$/i.exec(line);
    if (match) found.push(match[1]);
  }
  return Array.from(new Set(found));
}

/** Same-origin links on a page, in document order. */
export function linksFrom(html: string, baseUrl: string): string[] {
  const pattern = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  const found: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    const raw = decodeEntities((match[1] ?? match[2] ?? match[3] ?? '').trim());
    if (!raw || raw.startsWith('#')) continue;
    if (/^(mailto|tel|javascript|data|ftp):/i.test(raw)) continue;
    try {
      found.push(new URL(raw, baseUrl).toString());
    } catch {
      // A link that does not resolve is not a page candidate.
    }
    if (found.length >= MAX_HOMEPAGE_LINKS) break;
  }
  return found;
}

type Normalised =
  | { ok: true; key: string; url: string }
  | { ok: false; reason: ExclusionReason };

/**
 * One page, one address. The same page reachable as /pricing, /pricing/,
 * /pricing?utm_source=x and /pricing#plans must not fill three of the ten
 * slots, and every address returned has to be one this tool will fetch.
 */
export function normalisePageUrl(raw: string, opts: { origin: string; site: string }): Normalised {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'invalid' };
  if (url.username || url.password) return { ok: false, reason: 'invalid' };
  if (siteKeyOf(url.hostname) !== opts.site) return { ok: false, reason: 'off-site' };

  // Query strings are dropped: the same path with a tracking parameter is the
  // same page, and a report on ?utm_source=x would just be noise.
  url.search = '';
  url.hash = '';
  url.hostname = url.hostname.toLowerCase();
  if ((url.protocol === 'http:' && url.port === '80') || (url.protocol === 'https:' && url.port === '443')) {
    url.port = '';
  }
  url.pathname = url.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';

  if (NOT_A_PAGE_EXTENSION.test(url.pathname)) return { ok: false, reason: 'not-a-page' };
  if (BLOCKED_PATH.test(url.pathname)) return { ok: false, reason: 'blocked-path' };

  return { ok: true, key: url.toString(), url: url.toString() };
}

/** Shallow pages first: the homepage, then top-level sections, then the rest. */
function depthOf(url: string): number {
  const path = new URL(url).pathname;
  return path === '/' ? 0 : path.split('/').filter(Boolean).length;
}

async function tryFetchText(
  fetchText: (url: string) => Promise<{ text: string; finalUrl: string }>,
  url: string,
  notes: string[],
): Promise<{ text: string; finalUrl: string } | null> {
  try {
    return await fetchText(url);
  } catch (error) {
    const code = (error as { siteFetchCode?: string })?.siteFetchCode;
    const message = (error as Error)?.message || 'could not be read';
    notes.push(`${url} could not be read (${code ?? 'error'}): ${message}`);
    return null;
  }
}

export async function discoverSite(rawUrl: string, deps: DiscoverDeps = {}): Promise<Discovery> {
  const input = parseInput(rawUrl);
  const fetchText = deps.fetchText ?? defaultFetchText;
  const site = siteKeyOf(input.hostname);
  const origin = input.origin;
  const notes: string[] = [];

  let source: DiscoverySource | null = null;
  let candidates: string[] = [];

  // 1. A sitemap at the site, or an index of sitemaps.
  for (const candidate of sitemapCandidates(input)) {
    const doc = await tryFetchText(fetchText, candidate, notes);
    if (!doc) continue;

    const parsed = parseSitemap(doc.text);
    if (parsed.kind === 'urlset' && parsed.locations.length > 0) {
      candidates = parsed.locations;
      source = 'sitemap';
      notes.push(`Read ${parsed.locations.length} URLs from ${candidate}.`);
      break;
    }
    if (parsed.kind === 'index' && parsed.locations.length > 0) {
      source = 'sitemap-index';
      const children = parsed.locations.slice(0, MAX_CHILD_SITEMAPS);
      notes.push(
        `Read a sitemap index at ${candidate} listing ${parsed.locations.length} sitemaps; used the first ${children.length}.`,
      );
      for (const child of children) {
        const childDoc = await tryFetchText(fetchText, child, notes);
        if (!childDoc) continue;
        const childParsed = parseSitemap(childDoc.text);
        candidates.push(...childParsed.locations);
      }
      if (parsed.locations.length > children.length) {
        notes.push(
          `The other ${parsed.locations.length - children.length} sitemaps in the index were not read, to keep the scan short.`,
        );
      }
      break;
    }
    notes.push(`${candidate} was fetched but is not a sitemap.`);
  }

  // 2. A sitemap declared in robots.txt, for sites that keep it elsewhere.
  if (candidates.length === 0) {
    const robots = await tryFetchText(fetchText, `${origin}/robots.txt`, notes);
    if (robots) {
      const declared = sitemapsInRobots(robots.text).slice(0, 2);
      for (const sitemapUrl of declared) {
        let absolute = sitemapUrl;
        try {
          absolute = new URL(sitemapUrl, `${origin}/`).toString();
        } catch {
          continue;
        }
        const doc = await tryFetchText(fetchText, absolute, notes);
        if (!doc) continue;
        const parsed = parseSitemap(doc.text);
        if (parsed.kind === 'urlset' && parsed.locations.length > 0) {
          candidates = parsed.locations;
          source = 'robots-sitemap';
          notes.push(`Read ${parsed.locations.length} URLs from the sitemap declared in robots.txt (${absolute}).`);
          break;
        }
      }
    }
  }

  // 3. Last resort: the homepage's own links.
  if (candidates.length === 0) {
    const home = await tryFetchText(fetchText, input.toString(), notes);
    if (home) {
      // The homepage is the page that was just read, so it is always audited
      // first when there is no sitemap to go by.
      candidates = [home.finalUrl, ...linksFrom(home.text, home.finalUrl)];
      source = 'homepage-links';
      notes.push(
        `No sitemap was found, so the pages are the links on ${home.finalUrl} (${candidates.length} found).`,
      );
    }
  }

  if (candidates.length === 0) {
    return {
      siteUrl: rawUrl,
      origin,
      source,
      urls: [],
      excluded: [],
      excludedCounts: {},
      considered: 0,
      notes: [...notes, 'No pages could be discovered for this site.'],
    };
  }

  const seen = new Set<string>();
  const kept: string[] = [];
  const excluded: ExcludedPage[] = [];
  const excludedCounts: Partial<Record<ExclusionReason, number>> = {};
  const note = (reason: ExclusionReason, url: string) => {
    excludedCounts[reason] = (excludedCounts[reason] ?? 0) + 1;
    if (excluded.length < MAX_EXCLUDED_LISTED) excluded.push({ url, reason });
  };

  for (const candidate of candidates) {
    const normalised = normalisePageUrl(candidate, { origin, site });
    if (normalised.ok === false) {
      note(normalised.reason, candidate);
      continue;
    }
    if (seen.has(normalised.key)) {
      note('duplicate', normalised.url);
      continue;
    }
    seen.add(normalised.key);
    kept.push(normalised.url);
  }

  // Rank before the cap so the ten audited pages are the shallow ones, not
  // whichever ten happened to be first in the sitemap.
  kept.sort((a, b) => {
    const byDepth = depthOf(a) - depthOf(b);
    if (byDepth !== 0) return byDepth;
    if (a.length !== b.length) return a.length - b.length;
    return a.localeCompare(b);
  });

  const urls = kept.slice(0, MAX_PAGES);
  for (const over of kept.slice(MAX_PAGES)) note('beyond-cap', over);

  if (kept.length > MAX_PAGES) {
    notes.push(
      `${kept.length} pages were found and the first ${MAX_PAGES} were audited, so this report covers part of the site.`,
    );
  }

  return {
    siteUrl: rawUrl,
    origin,
    source,
    urls,
    excluded,
    excludedCounts,
    considered: candidates.length,
    notes,
  };
}
