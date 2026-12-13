import { describe, expect, it } from 'vitest';
import { buildSiteReport, describeIssue } from '../site-report';
import type { PageOutcome } from '../site-run';
import type { Discovery } from '../discovery-types';
import type { AuditAction, AuditReport } from '../report';

function action(overrides: Partial<AuditAction> & Pick<AuditAction, 'id' | 'title'>): AuditAction {
  return {
    severity: 'high',
    detail: 'Why it matters.',
    fix: '<meta name="description" content="x" />',
    fixLabel: 'HTML for <head>',
    points: 20,
    affectsScore: true,
    ...overrides,
  };
}

function report(url: string, score: number, actions: AuditAction[]): AuditReport {
  return {
    url,
    finalUrl: url,
    fetchedAt: '2026-12-13T00:00:00.000Z',
    truncated: false,
    score,
    tags: {
      title: 'A title',
      description: null,
      canonical: null,
      robots: null,
      ogTitle: null,
      ogImage: null,
      twitterCard: null,
    },
    findings: [
      { label: 'Title tag present', pass: true, value: 'A title' },
      { label: 'Meta description present', pass: false, value: null },
    ],
    actions,
    summary: { total: actions.length, critical: 0, high: actions.length, medium: 0, low: 0, pointsAvailable: 0 },
    notes: [],
  };
}

const discovery: Discovery = {
  siteUrl: 'https://example.com',
  origin: 'https://example.com',
  source: 'sitemap',
  urls: ['https://example.com/', 'https://example.com/pricing', 'https://example.com/blog'],
  excluded: [{ url: 'https://example.com/cart', reason: 'blocked-path' }],
  excludedCounts: { 'blocked-path': 1 },
  considered: 4,
  notes: ['Read 3 URLs from https://example.com/sitemap.xml.'],
};

const descriptionMissing = action({ id: 'missing-description', title: 'Add a meta description' });
const titleMissing = action({
  id: 'missing-title',
  title: 'Add a title tag',
  severity: 'critical',
  points: 20,
});

const outcomes: PageOutcome[] = [
  { url: 'https://example.com/', status: 'ok', report: report('https://example.com/', 80, [descriptionMissing]) },
  {
    url: 'https://example.com/pricing',
    status: 'ok',
    report: report('https://example.com/pricing', 50, [descriptionMissing, titleMissing]),
  },
  {
    url: 'https://example.com/blog',
    status: 'failed',
    error: { code: 'timeout', message: "The site didn't respond within 8 seconds." },
  },
];

describe('buildSiteReport: the site score', () => {
  it('averages the pages that answered and rounds it', () => {
    const site = buildSiteReport({ discovery, outcomes });
    expect(site.audited).toBe(2);
    expect(site.failed).toBe(1);
    expect(site.notAuditedCount).toBe(1);
    expect(site.siteScore).toBe(65);
    expect(site.scoreLow).toBe(50);
    expect(site.scoreHigh).toBe(80);
  });

  it('does not count a failed page as zero', () => {
    const site = buildSiteReport({ discovery, outcomes });
    // 80 and 50 only: a failed page would drag the mean to 43.
    expect(site.siteScore).toBe(65);
    const failedRow = site.pages.find((page) => page.status === 'failed');
    expect(failedRow?.score).toBeNull();
    expect(failedRow?.error?.code).toBe('timeout');
    expect(site.notes.join(' ')).toContain('1 page could not be read');
  });

  it('reports no score when nothing answered', () => {
    const site = buildSiteReport({
      discovery,
      outcomes: [{ url: 'https://example.com/', status: 'failed', error: { code: null, message: 'nope' } }],
    });
    expect(site.siteScore).toBeNull();
    expect(site.scoreLow).toBeNull();
    expect(site.scoreHigh).toBeNull();
  });

  it('keeps the discovery notes and adds one about the spread', () => {
    const site = buildSiteReport({ discovery, outcomes });
    expect(site.notes[0]).toContain('Read 3 URLs');
    expect(site.notes.join(' ')).toContain('Pages differ by up to 30 points');
    expect(site.sourceLabel).toBe('its sitemap');
  });
});

describe('buildSiteReport: issues across pages', () => {
  it('groups the same rule across pages, most repeated first', () => {
    const site = buildSiteReport({ discovery, outcomes });
    expect(site.issues.map((issue) => issue.id)).toEqual(['missing-description', 'missing-title']);

    const description = site.issues[0];
    expect(description.pageCount).toBe(2);
    expect(description.pages).toEqual(['https://example.com/', 'https://example.com/pricing']);
    expect(description.fix).toBe(descriptionMissing.fix);
  });

  it('never counts a failed page as having an issue', () => {
    const site = buildSiteReport({ discovery, outcomes });
    const allPages = site.issues.flatMap((issue) => issue.pages);
    expect(allPages).not.toContain('https://example.com/blog');
  });

  it('orders by how many pages are affected, then severity', () => {
    const site = buildSiteReport({
      discovery,
      outcomes: [
        {
          url: 'https://example.com/',
          status: 'ok',
          report: report('https://example.com/', 40, [
            action({ id: 'missing-canonical', title: 'Add a canonical link', severity: 'medium', points: 15 }),
            action({ id: 'missing-title', title: 'Add a title tag', severity: 'critical', points: 20 }),
          ]),
        },
      ],
    });
    // One page each: the critical one comes first.
    expect(site.issues.map((issue) => issue.id)).toEqual(['missing-title', 'missing-canonical']);
  });

  it('writes the headline the report shows', () => {
    const site = buildSiteReport({ discovery, outcomes });
    expect(describeIssue(site.issues[0], site.audited)).toBe(
      'Add a meta description on 2 of 2 pages',
    );
    expect(describeIssue(site.issues[1], site.audited)).toBe('Add a title tag on 1 of 2 pages');
    expect(describeIssue(site.issues[1], 1)).toBe('Add a title tag on 1 of 1 page');
  });

  it('keeps each page row for the expandable list', () => {
    const site = buildSiteReport({ discovery, outcomes });
    const pricing = site.pages.find((page) => page.url === 'https://example.com/pricing');
    expect(pricing?.issueCount).toBe(2);
    expect(pricing?.actions.map((item) => item.id)).toEqual(['missing-description', 'missing-title']);
    expect(pricing?.passed).toBe(1);
    expect(pricing?.total).toBe(2);
  });

  it('carries the exclusions through to the report', () => {
    const site = buildSiteReport({ discovery, outcomes });
    expect(site.excluded).toEqual([{ url: 'https://example.com/cart', reason: 'blocked-path' }]);
    expect(site.excludedCounts['blocked-path']).toBe(1);
  });
});
