import { describe, expect, it } from 'vitest';
import {
  decodeEntities,
  discoverSite,
  linksFrom,
  MAX_PAGES,
  normalisePageUrl,
  parseSitemap,
  sitemapCandidates,
  sitemapsInRobots,
} from '../discover';
import { SiteFetchError } from '@/lib/security/site-fetch-error';

/**
 * Discovery never touches the network here: every test hands in its own
 * fetchText, so the sitemap shapes, the fallbacks and the cap are pinned down
 * without depending on a real site being up or on what its sitemap holds today.
 */

type Docs = Record<string, { text: string; finalUrl?: string; contentType?: string }>;

function fakeFetch(docs: Docs) {
  const calls: string[] = [];
  const fetchText = async (url: string) => {
    calls.push(url);
    const doc = docs[url];
    if (!doc) {
      throw new SiteFetchError('http_error', 'Fetch failed: 404 Not Found', 'status 404');
    }
    return { text: doc.text, finalUrl: doc.finalUrl ?? url };
  };
  return { calls, fetchText };
}

const URLSET = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/about</loc></url>
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/pricing/</loc></url>
</urlset>`;

const INDEX = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://example.com/sitemap-pages.xml</loc></sitemap>
  <sitemap><loc>https://example.com/sitemap-posts.xml</loc></sitemap>
</sitemapindex>`;

describe('parseSitemap', () => {
  it('reads a urlset', () => {
    const parsed = parseSitemap(URLSET);
    expect(parsed.kind).toBe('urlset');
    expect(parsed.locations).toEqual([
      'https://example.com/about',
      'https://example.com/',
      'https://example.com/pricing/',
    ]);
  });

  it('reads a sitemap index', () => {
    const parsed = parseSitemap(INDEX);
    expect(parsed.kind).toBe('index');
    expect(parsed.locations).toEqual([
      'https://example.com/sitemap-pages.xml',
      'https://example.com/sitemap-posts.xml',
    ]);
  });

  it('handles a namespace prefix, CDATA and entities', () => {
    const parsed = parseSitemap(`<sm:urlset xmlns:sm="x">
      <sm:url><sm:loc><![CDATA[https://example.com/a?b=1]]></sm:loc></sm:url>
      <sm:url><sm:loc>https://example.com/search?q=a&amp;page=2</sm:loc></sm:url>
    </sm:urlset>`);
    expect(parsed.kind).toBe('urlset');
    expect(parsed.locations).toEqual([
      'https://example.com/a?b=1',
      'https://example.com/search?q=a&page=2',
    ]);
  });

  it('never throws on malformed input', () => {
    expect(parseSitemap('').kind).toBe('unknown');
    expect(parseSitemap('<html><body>not a sitemap').locations).toEqual([]);
    expect(parseSitemap('<urlset><url><loc>https://example.com/unclosed').locations).toEqual([]);
    expect(parseSitemap('<<<>>>&&&;;;').kind).toBe('unknown');
  });

  it('guesses the kind from the entries when the root element is missing', () => {
    const asIndex = parseSitemap('<loc>https://example.com/a.xml</loc><loc>https://example.com/b.xml</loc>');
    expect(asIndex.kind).toBe('index');
    const asSet = parseSitemap('<loc>https://example.com/about</loc>');
    expect(asSet.kind).toBe('urlset');
  });
});

describe('small parsers', () => {
  it('decodes the entities a sitemap or an href actually uses', () => {
    expect(decodeEntities('a&amp;b&lt;c&gt;d&quot;e&apos;f')).toBe('a&b<c>d"e\'f');
    expect(decodeEntities('&#65;&#x42;')).toBe('AB');
    expect(decodeEntities('&unknown;')).toBe('&unknown;');
  });

  it('reads Sitemap lines out of robots.txt', () => {
    const robots = 'User-agent: *\nDisallow: /admin\nSitemap: https://example.com/sitemap.xml\nsitemap: /sitemap2.xml\n';
    expect(sitemapsInRobots(robots)).toEqual(['https://example.com/sitemap.xml', '/sitemap2.xml']);
  });

  it('reads same-origin links and skips the ones that are not pages', () => {
    const html = `<a href="/about">About</a>
      <a class='pricing'>bad</a>
      <a href='https://example.com/contact'>Contact</a>
      <a href="mailto:hi@example.com">Mail</a>
      <a href="tel:+123">Phone</a>
      <a href="javascript:void(0)">Nope</a>
      <a href="#top">Top</a>
      <a href="https://other.example/x">Other</a>`;
    expect(linksFrom(html, 'https://example.com/')).toEqual([
      'https://example.com/about',
      'https://example.com/contact',
      'https://other.example/x',
    ]);
  });

  it('tries the sitemap under the given path before the site root', () => {
    expect(sitemapCandidates(new URL('https://example.com/blog'))).toEqual([
      'https://example.com/blog/sitemap.xml',
      'https://example.com/sitemap.xml',
    ]);
    expect(sitemapCandidates(new URL('https://example.com/'))).toEqual([
      'https://example.com/sitemap.xml',
    ]);
  });
});

describe('normalisePageUrl', () => {
  const opts = { origin: 'https://example.com', site: 'example.com' };

  it('collapses the same page to one address', () => {
    expect(normalisePageUrl('https://example.com/pricing/', opts)).toEqual({
      ok: true,
      key: 'https://example.com/pricing',
      url: 'https://example.com/pricing',
    });
    expect(normalisePageUrl('https://example.com/pricing?utm_source=x', opts)).toMatchObject({
      ok: true,
      url: 'https://example.com/pricing',
    });
    expect(normalisePageUrl('https://example.com/pricing#plans', opts)).toMatchObject({
      ok: true,
      url: 'https://example.com/pricing',
    });
    expect(normalisePageUrl('https://example.com/', opts)).toMatchObject({
      ok: true,
      url: 'https://example.com/',
    });
  });

  it('treats www and the bare domain as one site, and anything else as off-site', () => {
    expect(normalisePageUrl('https://www.example.com/about', opts)).toMatchObject({ ok: true });
    expect(normalisePageUrl('https://other.example/about', opts)).toEqual({
      ok: false,
      reason: 'off-site',
    });
  });

  it('rejects files, blocked paths and junk', () => {
    expect(normalisePageUrl('https://example.com/brochure.pdf', opts)).toEqual({
      ok: false,
      reason: 'not-a-page',
    });
    expect(normalisePageUrl('https://example.com/cart', opts)).toEqual({
      ok: false,
      reason: 'blocked-path',
    });
    expect(normalisePageUrl('https://example.com/login', opts)).toEqual({
      ok: false,
      reason: 'blocked-path',
    });
    expect(normalisePageUrl('not a url', opts)).toEqual({ ok: false, reason: 'invalid' });
    expect(normalisePageUrl('ftp://example.com/a', opts)).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('discoverSite', () => {
  it('reads a sitemap and ranks the shallowest pages first', async () => {
    const { fetchText } = fakeFetch({ 'https://example.com/sitemap.xml': { text: URLSET } });
    const result = await discoverSite('https://example.com', { fetchText });

    expect(result.source).toBe('sitemap');
    expect(result.origin).toBe('https://example.com');
    expect(result.urls).toEqual([
      'https://example.com/',
      'https://example.com/about',
      'https://example.com/pricing',
    ]);
    expect(result.notes.join(' ')).toContain('Read 3 URLs');
  });

  it('follows a sitemap index, but only the first three sitemaps', async () => {
    const fiveChildren = `<sitemapindex>${[1, 2, 3, 4, 5]
      .map((n) => `<sitemap><loc>https://example.com/sm-${n}.xml</loc></sitemap>`)
      .join('')}</sitemapindex>`;
    const docs: Docs = { 'https://example.com/sitemap.xml': { text: fiveChildren } };
    for (const n of [1, 2, 3, 4, 5]) {
      docs[`https://example.com/sm-${n}.xml`] = {
        text: `<urlset><url><loc>https://example.com/p${n}</loc></url></urlset>`,
      };
    }

    const { fetchText, calls } = fakeFetch(docs);
    const result = await discoverSite('https://example.com', { fetchText });

    expect(result.source).toBe('sitemap-index');
    expect(result.urls).toEqual([
      'https://example.com/p1',
      'https://example.com/p2',
      'https://example.com/p3',
    ]);
    expect(calls).not.toContain('https://example.com/sm-4.xml');
    expect(result.notes.join(' ')).toContain('The other 2 sitemaps in the index were not read');
  });

  it('falls back to the homepage links when the sitemap is malformed', async () => {
    const { fetchText } = fakeFetch({
      'https://example.com/sitemap.xml': { text: '<html><body>404 page</body></html>' },
      'https://example.com/': {
        text: '<a href="/about">About</a><a href="https://other.example/x">Other</a><a href="/cart">Cart</a>',
      },
    });

    const result = await discoverSite('https://example.com', { fetchText });

    expect(result.source).toBe('homepage-links');
    expect(result.urls).toEqual(['https://example.com/', 'https://example.com/about']);
    expect(result.excludedCounts['off-site']).toBe(1);
    expect(result.excludedCounts['blocked-path']).toBe(1);
    expect(result.notes.join(' ')).toContain('was fetched but is not a sitemap');
  });

  it('uses a sitemap declared in robots.txt', async () => {
    const { fetchText } = fakeFetch({
      'https://example.com/robots.txt': { text: 'Sitemap: https://example.com/map.xml\n' },
      'https://example.com/map.xml': {
        text: '<urlset><url><loc>https://example.com/</loc></url><url><loc>https://example.com/docs</loc></url></urlset>',
      },
    });

    const result = await discoverSite('https://example.com', { fetchText });

    expect(result.source).toBe('robots-sitemap');
    expect(result.urls).toEqual(['https://example.com/', 'https://example.com/docs']);
  });

  it('de-duplicates and caps the list, and says why each page was left out', async () => {
    const many = Array.from({ length: 14 }, (_, index) => `https://example.com/page-${index + 1}`);
    const dupes = [
      'https://example.com/page-1/',
      'https://example.com/page-1?utm_source=x',
      'https://example.com/page-1#top',
      'https://example.com/brochure.pdf',
    ];
    const sitemap = `<urlset>${[...many, ...dupes]
      .map((loc) => `<url><loc>${loc}</loc></url>`)
      .join('')}</urlset>`;

    const { fetchText } = fakeFetch({ 'https://example.com/sitemap.xml': { text: sitemap } });
    const result = await discoverSite('https://example.com', { fetchText });

    expect(result.urls).toHaveLength(MAX_PAGES);
    expect(result.excludedCounts['duplicate']).toBe(3);
    expect(result.excludedCounts['not-a-page']).toBe(1);
    expect(result.excludedCounts['beyond-cap']).toBe(4);
    expect(result.considered).toBe(18);
    expect(result.notes.join(' ')).toContain('so this report covers part of the site');
    // Every exclusion carries a reason the UI can print.
    for (const item of result.excluded) expect(typeof item.reason).toBe('string');
  });

  it('returns an empty list with notes when nothing can be read at all', async () => {
    const { fetchText } = fakeFetch({});
    const result = await discoverSite('https://example.com', { fetchText });

    expect(result.urls).toEqual([]);
    expect(result.source).toBeNull();
    expect(result.notes.join(' ')).toContain('No pages could be discovered for this site.');
  });

  it('rejects an address that is not a public http(s) URL', async () => {
    const { fetchText } = fakeFetch({});
    await expect(discoverSite('not a url', { fetchText })).rejects.toMatchObject({
      siteFetchCode: 'invalid_url',
    });
    await expect(discoverSite('file:///etc/passwd', { fetchText })).rejects.toMatchObject({
      siteFetchCode: 'invalid_url',
    });
  });

  it('tries the sitemap under a path before the site root', async () => {
    const { fetchText, calls } = fakeFetch({
      'https://example.com/blog/sitemap.xml': {
        text: '<urlset><url><loc>https://example.com/blog/post</loc></url></urlset>',
      },
    });
    const result = await discoverSite('https://example.com/blog', { fetchText });

    expect(calls[0]).toBe('https://example.com/blog/sitemap.xml');
    expect(result.urls).toEqual(['https://example.com/blog/post']);
  });
});
