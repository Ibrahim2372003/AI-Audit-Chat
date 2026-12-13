import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SiteReport } from '../SiteReport';
import { buildSiteReport } from '@/lib/audit/site-report';
import type { PageOutcome } from '@/lib/audit/site-run';
import type { Discovery } from '@/lib/audit/discovery-types';
import type { AuditAction, AuditReport } from '@/lib/audit/report';

function action(id: string, title: string, severity: AuditAction['severity'] = 'high'): AuditAction {
  return {
    id,
    severity,
    title,
    detail: `${title} because it matters.`,
    fix: `<meta data-fix="${id}" />`,
    fixLabel: 'HTML for <head>',
    points: 20,
    affectsScore: true,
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

const description = action('missing-description', 'Add a meta description');
const title = action('missing-title', 'Add a title tag', 'critical');

const outcomes: PageOutcome[] = [
  { url: 'https://example.com/', status: 'ok', report: report('https://example.com/', 80, [description]) },
  {
    url: 'https://example.com/pricing',
    status: 'ok',
    report: report('https://example.com/pricing', 50, [description, title]),
  },
  {
    url: 'https://example.com/blog',
    status: 'failed',
    error: { code: 'timeout', message: "The site didn't respond within 8 seconds." },
  },
];

function renderReport() {
  const site = buildSiteReport({ discovery, outcomes, generatedAt: '2026-12-13T00:00:00.000Z' });
  const onRecheck = vi.fn();
  render(<SiteReport report={site} onRecheck={onRecheck} />);
  return { site, onRecheck };
}

describe('SiteReport', () => {
  it('shows the site score and how many pages it covers', () => {
    renderReport();
    expect(screen.getByText('65/100')).toBeInTheDocument();
    expect(screen.getByText(/3 pages checked, 1 failed, from its sitemap/)).toBeInTheDocument();
    expect(screen.getByText('pages range 50 to 80')).toBeInTheDocument();
  });

  it('groups an issue across pages and names the pages', async () => {
    const user = userEvent.setup();
    renderReport();

    expect(
      screen.getByRole('heading', { name: 'Add a meta description on 2 of 2 pages' }),
    ).toBeInTheDocument();

    await user.click(screen.getByText('Pages affected (2) and an example fix'));
    const pages = screen.getByRole('list', { name: 'Pages affected by Add a meta description' });
    expect(within(pages).getAllByRole('listitem')).toHaveLength(2);
    expect(within(pages).getByText('https://example.com/pricing')).toBeInTheDocument();
  });

  it('lists every page with its score and fix count', () => {
    renderReport();
    const rows = screen.getAllByRole('row');
    // header plus three pages
    expect(rows).toHaveLength(4);
    expect(rows[1]).toHaveTextContent('https://example.com/');
    expect(rows[1]).toHaveTextContent('80/100');
    expect(rows[3]).toHaveTextContent('Failed');
  });

  it('expands a page into its own fix list', async () => {
    const user = userEvent.setup();
    renderReport();

    await user.click(
      screen.getByRole('button', { name: 'Show fixes for https://example.com/pricing' }),
    );

    const fixes = screen.getByRole('list', { name: 'Fixes in priority order' });
    expect(within(fixes).getAllByRole('listitem')).toHaveLength(2);
    expect(within(fixes).getByText('Add a title tag')).toBeInTheDocument();
    expect(within(fixes).getByText('<meta data-fix="missing-title" />')).toBeInTheDocument();

    // The button now offers to hide it again.
    expect(
      screen.getByRole('button', { name: 'Hide fixes for https://example.com/pricing' }),
    ).toBeInTheDocument();
  });

  it('explains a failed page instead of showing it as a zero', async () => {
    const user = userEvent.setup();
    renderReport();

    await user.click(
      screen.getByRole('button', { name: 'Show fixes for https://example.com/blog' }),
    );
    expect(
      screen.getByText(/This page could not be read, so it has no score and no fixes./),
    ).toBeInTheDocument();
    // The reason is on the row itself and again in the expanded panel.
    expect(screen.getAllByText(/didn't respond within 8 seconds/).length).toBeGreaterThan(0);
  });

  it('says which pages were left out and why', () => {
    renderReport();
    expect(screen.getByText('1 page was not audited')).toBeInTheDocument();
    expect(screen.getByText('https://example.com/cart')).toBeInTheDocument();
    expect(screen.getByText(/a path this tool skips/)).toBeInTheDocument();
  });

  it('caps the rendered excluded-page list', () => {
    const excluded = Array.from({ length: 60 }, (_, index) => ({
      url: `https://example.com/excluded-${index}`,
      reason: 'blocked-path' as const,
    }));
    const site = buildSiteReport({
      discovery: { ...discovery, excluded, considered: 60, excludedCounts: { 'blocked-path': 60 } },
      outcomes: [],
      generatedAt: '2026-12-13T00:00:00.000Z',
    });
    render(<SiteReport report={site} onRecheck={() => {}} />);

    const list = screen.getByRole('list', { name: 'Excluded pages' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(50);
    expect(screen.getByText(/Listing 50 of 60 pages with reasons/)).toBeInTheDocument();
  });

  it('rechecks the whole site from the button', async () => {
    const user = userEvent.setup();
    const { onRecheck } = renderReport();
    await user.click(screen.getByRole('button', { name: 'Recheck this site' }));
    expect(onRecheck).toHaveBeenCalledTimes(1);
  });

  it('says plainly when no page could be read', () => {
    const site = buildSiteReport({
      discovery,
      outcomes: [
        { url: 'https://example.com/', status: 'failed', error: { code: null, message: 'Nope.' } },
      ],
      generatedAt: '2026-12-13T00:00:00.000Z',
    });
    render(<SiteReport report={site} onRecheck={() => {}} />);
    expect(screen.getByText('No score')).toBeInTheDocument();
    expect(screen.getByText('no page could be scored')).toBeInTheDocument();
  });
});
