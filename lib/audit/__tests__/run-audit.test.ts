import { describe, expect, it, vi } from 'vitest';
import { runAudit } from '../run-audit';
import { SiteFetchError } from '../../security/site-fetch-error';
import { TAG_LIMITS } from '../../ai/tools/meta-extract';

const HTML = `<html><head>
<title>A reasonably sized page title</title>
<meta name="description" content="A description">
<link rel="canonical" href="https://example.com/">
<meta property="og:title" content="OG title">
<meta property="og:image" content="https://example.com/i.png">
<meta name="twitter:card" content="summary">
</head><body></body></html>`;

describe('runAudit', () => {
  it('returns the score, tags and findings without touching the network', async () => {
    const result = await runAudit('https://example.com/', {
      fetchHtml: async () => ({ html: HTML, finalUrl: 'https://example.com/', truncated: false }),
    });
    expect(result.url).toBe('https://example.com/');
    expect(result.finalUrl).toBe('https://example.com/');
    expect(result.score).toBe(100);
    expect(result.findings.every((finding) => finding.pass)).toBe(true);
    expect(result.truncated).toBe(false);
    expect(Date.parse(result.fetchedAt)).not.toBeNaN();
  });

  it('reports the URL it actually read after a redirect', async () => {
    const result = await runAudit('http://example.com/', {
      fetchHtml: async () => ({
        html: HTML,
        finalUrl: 'https://www.example.com/',
        truncated: false,
      }),
    });
    expect(result.url).toBe('http://example.com/');
    expect(result.finalUrl).toBe('https://www.example.com/');
  });

  it('rethrows a site failure unchanged and never produces a score', async () => {
    const original = new SiteFetchError('http_error', 'Fetch failed: 403 Forbidden', 'status 403');
    await expect(
      runAudit('https://example.com/', {
        fetchHtml: async () => {
          throw original;
        },
        log: () => {},
      }),
    ).rejects.toBe(original);
  });

  it('logs the host and code on failure, never the full URL', async () => {
    const log = vi.fn();
    await expect(
      runAudit('https://example.com/private/path?token=SECRET', {
        fetchHtml: async () => {
          throw new SiteFetchError('timeout', 'The site did not respond.', 'deadline exceeded');
        },
        log,
      }),
    ).rejects.toBeInstanceOf(SiteFetchError);

    expect(log).toHaveBeenCalledTimes(1);
    const fields = log.mock.calls[0][1] as Record<string, unknown>;
    expect(fields.host).toBe('example.com');
    expect(fields.code).toBe('timeout');
    expect(JSON.stringify(fields)).not.toContain('SECRET');
    expect(JSON.stringify(fields)).not.toContain('/private/path');
  });

  it('bounds what leaves the runner, even when the page inflates a tag', async () => {
    const huge = 'x'.repeat(5000);
    const result = await runAudit('https://example.com/', {
      fetchHtml: async () => ({
        html: `<head><title>${huge}</title><meta name="description" content="${huge}"></head>`,
        finalUrl: 'https://example.com/',
        truncated: false,
      }),
    });
    expect(Array.from(result.tags.title as string).length).toBeLessThanOrEqual(TAG_LIMITS.title);
    expect(Array.from(result.tags.description as string).length).toBeLessThanOrEqual(
      TAG_LIMITS.description,
    );
    // scoring still ran on the full value, so the length finding is honest
    const lengthFinding = result.findings.find((f) => f.label.startsWith('Title length'));
    expect(lengthFinding?.pass).toBe(false);
  });
});
