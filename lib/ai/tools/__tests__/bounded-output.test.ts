import { describe, expect, it } from 'vitest';
import { runFetchMetaTags } from '../fetch-meta-tags';
import {
  TAG_LIMITS,
  boundFindings,
  boundTags,
  clampText,
  extractMetaTags,
  scoreTags,
} from '../meta-extract';

const TITLE = '<title>A perfectly reasonable page title</title>';
const run = (html: string) =>
  runFetchMetaTags('https://example.test/', {
    fetchHtml: async () => ({ html, finalUrl: 'https://example.test/', truncated: false }),
    log: () => {},
  });
const perfectPage = (description: string) =>
  `<head>${TITLE}<meta name="description" content="${description}">` +
  '<link rel="canonical" href="https://example.test/"><meta property="og:title" content="t">' +
  '<meta property="og:image" content="https://x.test/i.png"><meta name="twitter:card" content="summary"></head>';
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

describe('clampText', () => {
  it('leaves strings at or under the limit untouched', () => {
    expect(clampText('', 10)).toBe('');
    expect(clampText('short', 10)).toBe('short');
    expect(clampText('x'.repeat(10), 10)).toBe('x'.repeat(10));
  });

  it('cuts to the limit and ends with an ellipsis', () => {
    expect(clampText('x'.repeat(11), 10)).toBe('x'.repeat(9) + '…');
    const clamped = clampText('a'.repeat(1000), 10);
    expect(Array.from(clamped)).toHaveLength(10);
    expect(clamped.endsWith('…')).toBe(true);
  });

  it('counts code points and never splits an emoji', () => {
    expect(clampText('😀'.repeat(5), 5)).toBe('😀'.repeat(5)); // 10 UTF-16 units, 5 code points
    const clamped = clampText('😀'.repeat(500), 11);
    expect(Array.from(clamped)).toHaveLength(11);
    expect(clamped).toBe('😀'.repeat(10) + '…');
    expect(LONE_SURROGATE.test(clamped)).toBe(false);
  });

  it('stays fast and bounded on a multi-megabyte string', () => {
    const started = Date.now();
    const clamped = clampText('a'.repeat(5_000_000), 600);
    expect(Date.now() - started).toBeLessThan(500);
    expect(clamped).toHaveLength(600);
  });

  it('treats a nonsensical limit as 1', () => {
    expect(clampText('abc', 0)).toBe('…');
    expect(clampText('abc', -5)).toBe('…');
  });
});

describe('boundTags / boundFindings', () => {
  const huge = 'z'.repeat(10_000);
  const hugeTags = {
    title: huge, description: huge, canonical: huge, robots: huge,
    ogTitle: huge, ogImage: huge, twitterCard: huge,
  };

  it('caps every field at its own limit and keeps nulls', () => {
    const bounded = boundTags(hugeTags);
    expect(bounded.title).toHaveLength(TAG_LIMITS.title);
    expect(bounded.description).toHaveLength(TAG_LIMITS.description);
    expect(bounded.canonical).toHaveLength(TAG_LIMITS.url);
    expect(bounded.robots).toHaveLength(TAG_LIMITS.robots);
    expect(bounded.ogTitle).toHaveLength(TAG_LIMITS.ogTitle);
    expect(bounded.ogImage).toHaveLength(TAG_LIMITS.url);
    expect(bounded.twitterCard).toHaveLength(TAG_LIMITS.twitterCard);
    expect(boundTags({ ...hugeTags, title: null }).title).toBeNull();
  });

  it('returns ordinary values unchanged', () => {
    const ordinary = {
      title: 'A normal title', description: 'A normal description.', canonical: 'https://x.test/',
      robots: 'index, follow', ogTitle: 'OG', ogImage: 'https://x.test/i.png', twitterCard: 'summary',
    };
    expect(boundTags(ordinary)).toEqual(ordinary);
  });

  it('caps finding values but keeps labels and pass flags', () => {
    const findings = boundFindings([
      { label: 'Meta description present', pass: true, value: huge },
      { label: 'Open Graph title present', pass: false, value: null },
    ]);
    expect(findings[0].value).toHaveLength(TAG_LIMITS.findingValue);
    expect(findings[0].label).toBe('Meta description present');
    expect(findings[0].pass).toBe(true);
    expect(findings[1]).toEqual({ label: 'Open Graph title present', pass: false, value: null });
  });
});

describe('runFetchMetaTags bounds everything that leaves the tool', () => {
  it('REGRESSION: a 1.9 MB description cannot inflate the tool result', async () => {
    const giant = 'a'.repeat(1_900_000);
    const result = await run(perfectPage(giant));
    expect(result.tags.description!.length).toBeLessThanOrEqual(TAG_LIMITS.description);
    for (const finding of result.findings) {
      expect((finding.value ?? '').length).toBeLessThanOrEqual(TAG_LIMITS.findingValue);
    }
    // what the chat model receives as the tool result, and what the card renders
    expect(JSON.stringify(result).length).toBeLessThan(10_000);
  });

  it('does not change the score or the pass/fail of any check', async () => {
    const small = await run(perfectPage('A short description.'));
    const giant = await run(perfectPage('a'.repeat(1_900_000)));
    expect(giant.score).toBe(100);
    expect(giant.score).toBe(small.score);
    expect(giant.findings.map((f) => f.pass)).toEqual(small.findings.map((f) => f.pass));
    expect(giant.findings.map((f) => f.label)).toEqual(small.findings.map((f) => f.label));
  });

  it('keeps the TRUE title length in findings even though the title text is bounded', async () => {
    const result = await run(`<head><title>${'t'.repeat(5000)}</title></head>`);
    expect(result.tags.title!.length).toBeLessThanOrEqual(TAG_LIMITS.title);
    const row = result.findings.find((f) => /length/i.test(f.label))!;
    expect(row.pass).toBe(false);
    expect(row.value).toBe('5000 chars (not scored)');
    expect(result.score).toBe(20); // presence points are unaffected by length or bounding
  });

  it('leaves a title under the cap exactly as measured before', async () => {
    const result = await run(`<head><title>${'t'.repeat(61)}</title></head>`);
    expect(result.tags.title).toBe('t'.repeat(61));
    expect(result.findings.find((f) => /length/i.test(f.label))!.value).toBe('61 chars (not scored)');
  });

  it('returns ordinary pages exactly as the unbounded pipeline would', async () => {
    const html = perfectPage("Don't miss &amp; learn") + '<meta name="robots" content="noindex, nofollow">';
    const result = await run(html);
    const full = extractMetaTags(html);
    expect(result.tags).toEqual(full);
    expect(result.findings).toEqual(scoreTags(full).findings);
    expect(result.score).toBe(scoreTags(full).score);
  });

  it('bounds hostile URLs and every other string field', async () => {
    const longUrl = 'https://x.test/' + 'p'.repeat(10_000);
    const result = await run(
      `<head>${TITLE}<link rel="canonical" href="${longUrl}"><meta property="og:image" content="${longUrl}">` +
        `<meta property="og:title" content="${'o'.repeat(5000)}"><meta name="robots" content="${'r'.repeat(5000)}">` +
        `<meta name="twitter:card" content="${'c'.repeat(5000)}"></head>`,
    );
    expect(result.tags.canonical!.length).toBeLessThanOrEqual(TAG_LIMITS.url);
    expect(result.tags.ogImage!.length).toBeLessThanOrEqual(TAG_LIMITS.url);
    expect(result.tags.ogTitle!.length).toBeLessThanOrEqual(TAG_LIMITS.ogTitle);
    expect(result.tags.robots!.length).toBeLessThanOrEqual(TAG_LIMITS.robots);
    expect(result.tags.twitterCard!.length).toBeLessThanOrEqual(TAG_LIMITS.twitterCard);
    for (const finding of result.findings) {
      expect((finding.value ?? '').length).toBeLessThanOrEqual(TAG_LIMITS.url);
    }
  });
});
