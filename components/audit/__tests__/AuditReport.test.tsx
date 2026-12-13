import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AuditReport } from '../AuditReport';
import { buildAuditReport } from '@/lib/audit/report';
import type { AuditRun } from '@/lib/audit/run-audit';

function makeRun(overrides: Partial<AuditRun> = {}): AuditRun {
  return {
    url: 'https://example.com/',
    finalUrl: 'https://example.com/',
    fetchedAt: '2026-12-13T00:00:00.000Z',
    truncated: false,
    score: 20,
    tags: {
      title: 'Example Domain',
      description: null,
      canonical: null,
      robots: null,
      ogTitle: null,
      ogImage: null,
      twitterCard: null,
    },
    findings: [
      { label: 'Title tag present', pass: true, value: 'Example Domain' },
      { label: 'Meta description present', pass: false, value: null },
      { label: 'Canonical link present', pass: false, value: null },
    ],
    ...overrides,
  };
}

describe('AuditReport', () => {
  it('leads with the score and the number of fixes', () => {
    const report = buildAuditReport(makeRun());
    render(<AuditReport report={report} onRecheck={() => {}} />);

    // the header badge, plus the same badge inside the reused findings card
    expect(screen.getAllByLabelText('Score 20 out of 100')).toHaveLength(2);
    // shown once in the header, and again inside the reused findings card
    expect(screen.getAllByText('https://example.com/').length).toBeGreaterThan(1);
    expect(screen.getByText(/1 of 3 checks passed/)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: `${report.actions.length} fixes, in this order` }),
    ).toBeInTheDocument();
  });

  it('lists the fixes as an ordered list, most important first', () => {
    const report = buildAuditReport(makeRun());
    render(<AuditReport report={report} onRecheck={() => {}} />);

    const list = screen.getByRole('list', { name: /fixes in priority order/i });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(report.actions.length);
    expect(items[0]).toHaveTextContent(report.actions[0].title);
    expect(items[0]).toHaveTextContent('High');
    expect(items[0]).toHaveTextContent('+20 points');
  });

  it('marks an advisory fix as not scored instead of pretending it moves the score', () => {
    const report = buildAuditReport(makeRun({ tags: { ...makeRun().tags, robots: 'noindex' } }));
    render(<AuditReport report={report} onRecheck={() => {}} />);

    const item = screen
      .getAllByRole('listitem')
      .find((li) => li.textContent?.includes('not to index it'));
    expect(item).toBeDefined();
    expect(within(item as HTMLElement).getByText('Not scored')).toBeInTheDocument();
    expect(within(item as HTMLElement).getByText('Critical')).toBeInTheDocument();
  });

  it('shows the snippet to paste for each fix', () => {
    const report = buildAuditReport(makeRun());
    render(<AuditReport report={report} onRecheck={() => {}} />);

    const canonical = report.actions.find((action) => action.id === 'missing-canonical');
    expect(screen.getByText(canonical?.fix as string)).toBeInTheDocument();
  });

  it('copies a fix to the clipboard and says so', async () => {
    const user = userEvent.setup();
    const report = buildAuditReport(makeRun());
    render(<AuditReport report={report} onRecheck={() => {}} />);

    const copyButton = screen.getByRole('button', { name: /copy add a meta description/i });
    await user.click(copyButton);

    expect(await navigator.clipboard.readText()).toBe(
      report.actions.find((action) => action.id === 'missing-description')?.fix,
    );
    expect(copyButton).toHaveTextContent('Copied');
  });

  it('says so plainly when there is nothing to fix', () => {
    const report = buildAuditReport(
      makeRun({
        score: 100,
        tags: {
          title: 'A perfectly reasonable page title',
          description: 'A description.',
          canonical: 'https://example.com/',
          robots: 'index, follow',
          ogTitle: 'OG',
          ogImage: 'https://example.com/i.png',
          twitterCard: 'summary',
        },
        findings: [{ label: 'Title tag present', pass: true, value: 'A perfectly reasonable page title' }],
      }),
    );
    render(<AuditReport report={report} onRecheck={() => {}} />);

    expect(screen.getByRole('heading', { name: /no fixes needed/i })).toBeInTheDocument();
    expect(screen.getByText(/nothing to fix in the checks below/i)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: /fixes in priority order/i })).not.toBeInTheDocument();
  });

  it('calls onRecheck when the recheck button is pressed', async () => {
    const user = userEvent.setup();
    const onRecheck = vi.fn();
    render(<AuditReport report={buildAuditReport(makeRun())} onRecheck={onRecheck} />);

    await user.click(screen.getByRole('button', { name: /recheck this page/i }));
    expect(onRecheck).toHaveBeenCalledTimes(1);
  });

  it('disables the recheck button while a recheck is in flight', () => {
    render(<AuditReport report={buildAuditReport(makeRun())} onRecheck={() => {}} rechecking />);
    expect(screen.getByRole('button', { name: /rechecking/i })).toBeDisabled();
  });

  it('surfaces partial-result notes above the fixes', () => {
    const report = buildAuditReport(
      makeRun({ finalUrl: 'https://www.example.com/', truncated: true }),
    );
    render(<AuditReport report={report} onRecheck={() => {}} />);

    expect(screen.getByText(/these checks are for https:\/\/www\.example\.com\//i)).toBeInTheDocument();
    expect(screen.getByText(/larger than the 2 MB limit/i)).toBeInTheDocument();
  });

  it('keeps the full checklist available behind a disclosure, reusing the chat findings card', () => {
    const report = buildAuditReport(makeRun());
    render(<AuditReport report={report} onRecheck={() => {}} />);

    expect(screen.getByText(/every check \(1\/3 passed\)/i)).toBeInTheDocument();
    // the reused card renders its own score badge and pass/fail table
    expect(screen.getAllByLabelText('Score 20 out of 100').length).toBeGreaterThan(1);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('Meta description present')).toBeInTheDocument();
  });
});
