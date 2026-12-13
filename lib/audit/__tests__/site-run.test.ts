import { describe, expect, it } from 'vitest';
import { estimateRemainingMs, formatRemainingTime, runSiteAudit } from '../site-run';
import type { AuditReport } from '../report';

function report(url: string): AuditReport {
  return {
    url,
    finalUrl: url,
    fetchedAt: '2026-12-13T00:00:00.000Z',
    truncated: false,
    score: 50,
    tags: {
      title: 'A title',
      description: null,
      canonical: null,
      robots: null,
      ogTitle: null,
      ogImage: null,
      twitterCard: null,
    },
    findings: [],
    actions: [],
    summary: { total: 0, critical: 0, high: 0, medium: 0, low: 0, pointsAvailable: 0 },
    notes: [],
  };
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('runSiteAudit', () => {
  it('keeps results in the order the pages were listed, whatever finishes first', async () => {
    const urls = ['https://example.com/a', 'https://example.com/b', 'https://example.com/c'];
    const outcomes = await runSiteAudit({
      urls,
      concurrency: 3,
      audit: async (url) => {
        // The last page finishes first.
        await delay(url.endsWith('/c') ? 1 : url.endsWith('/b') ? 5 : 10);
        return report(url);
      },
    });

    expect(outcomes.map((outcome) => outcome.url)).toEqual(urls);
    expect(outcomes.every((outcome) => outcome.status === 'ok')).toBe(true);
  });

  it('never runs more audits at once than the concurrency allows', async () => {
    let inFlight = 0;
    let peak = 0;
    const urls = Array.from({ length: 7 }, (_, index) => `https://example.com/${index}`);

    await runSiteAudit({
      urls,
      concurrency: 2,
      audit: async (url) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await delay(2);
        inFlight -= 1;
        return report(url);
      },
    });

    expect(peak).toBe(2);
  });

  it('records a failed page instead of throwing the whole run away', async () => {
    const outcomes = await runSiteAudit({
      urls: ['https://example.com/ok', 'https://example.com/bad'],
      concurrency: 2,
      audit: async (url) => {
        if (url.endsWith('/bad')) {
          const error = new Error('The site didn\'t respond within 8 seconds.');
          (error as Error & { code?: string }).code = 'timeout';
          throw error;
        }
        return report(url);
      },
    });

    expect(outcomes[0].status).toBe('ok');
    expect(outcomes[1]).toEqual({
      url: 'https://example.com/bad',
      status: 'failed',
      error: { code: 'timeout', message: "The site didn't respond within 8 seconds." },
    });
  });

  it('falls back to a readable message when the failure is not an Error', async () => {
    const outcomes = await runSiteAudit({
      urls: ['https://example.com/x'],
      audit: async () => {
        throw 'boom';
      },
    });
    expect(outcomes[0]).toEqual({
      url: 'https://example.com/x',
      status: 'failed',
      error: { code: null, message: 'The audit failed.' },
    });
  });

  it('reports progress once per page', async () => {
    const seen: number[] = [];
    const urls = ['https://example.com/1', 'https://example.com/2', 'https://example.com/3'];

    await runSiteAudit({
      urls,
      concurrency: 2,
      audit: async (url) => report(url),
      onProgress: ({ done, total }) => {
        expect(total).toBe(3);
        seen.push(done);
      },
    });

    expect(seen.sort((a, b) => a - b)).toEqual([1, 2, 3]);
  });

  it('reports checking, done and failed states for each page', async () => {
    const started: string[] = [];
    const states: string[] = [];
    await runSiteAudit({ urls: ['a', 'b'], concurrency: 1, audit: async (url) => { if (url === 'b') throw new Error('offline'); return report(url); }, onStart: ({ url }) => started.push(url), onProgress: ({ state }) => states.push(state) });
    expect(started).toEqual(['a', 'b']);
    expect(states).toEqual(['done', 'failed']);
  });

  it('handles an empty list without calling anything', async () => {
    let calls = 0;
    const outcomes = await runSiteAudit({
      urls: [],
      audit: async (url) => {
        calls += 1;
        return report(url);
      },
    });
    expect(outcomes).toEqual([]);
    expect(calls).toBe(0);
  });
});


describe('site scan time estimate', () => {
  it('estimates remaining wall-clock time from observed completion rate and concurrency', () => {
    expect(estimateRemainingMs(4, 10, 20_000, 2)).toBe(30_000);
  });

  it('avoids a made-up estimate until a page completes and at completion', () => {
    expect(estimateRemainingMs(0, 10, 0, 6)).toBeNull();
    expect(estimateRemainingMs(10, 10, 20_000, 6)).toBeNull();
    expect(formatRemainingTime(null)).toBe('Estimating time remaining…');
  });

  it('formats a rough remaining time without a fake progress percentage', () => {
    expect(formatRemainingTime(61_000)).toBe('About 2 minutes remaining');
    expect(formatRemainingTime(1)).toBe('Less than a minute remaining');
  });
});
