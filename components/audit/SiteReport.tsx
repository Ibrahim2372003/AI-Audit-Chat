'use client';

import { Fragment, useState } from 'react';

import type { SiteReport as SiteReportData } from '@/lib/audit/site-report';
import { describeIssue } from '@/lib/audit/site-report';
import { EXCLUSION_LABELS, type ExclusionReason } from '@/lib/audit/discovery-types';
import { ActionList } from './ActionList';
import { CopyButton } from './CopyButton';

const MAX_RENDERED_EXCLUDED_PAGES = 50;

const SEVERITY_CLASS: Record<string, string> = {
  critical: 'border-[#F0665A]/50 bg-[#F0665A]/10 text-[#F0665A]',
  high: 'border-[#E8B44D]/50 bg-[#E8B44D]/10 text-[#E8B44D]',
  medium: 'border-[#7C9CFF]/50 bg-[#7C9CFF]/10 text-[#AFC1FF]',
  low: 'border-[#262B36] bg-[#12151C] text-[#8891A3]',
};

function scoreColour(score: number): string {
  return score >= 80 ? '#4FD1A5' : score >= 50 ? '#E8B44D' : '#F0665A';
}

function ScoreBadge({ score, label }: { score: number; label: string }) {
  const colour = scoreColour(score);
  return (
    <span
      className="inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold"
      style={{ color: colour, backgroundColor: `${colour}1A` }}
      aria-label={`${label} ${score} out of 100`}
    >
      {score}/100
    </span>
  );
}

type Props = {
  report: SiteReportData;
  /** Omitted when the report is read back from history: there is no site to re-scan there. */
  onRecheck?: () => void;
  rechecking?: boolean;
};

/**
 * The site report: one score for the pages that answered, the fixes that
 * repeat across pages first, then every page with its own list.
 *
 * The order is the point. Ten separate page reports tell you nothing about
 * where to start; "no meta description on 7 of 10 pages" tells you it is one
 * template, not seven mistakes.
 */
export function SiteReport({ report, onRecheck, rechecking = false }: Props) {
  const [openPages, setOpenPages] = useState<Record<string, boolean>>({});
  const excludedCount = report.excluded.reduce((sum, item) => sum + 1, 0);
  const notAuditedCount = report.notAuditedCount;

  return (
    <section aria-labelledby="site-report-heading" className="mt-8">
      <h2 id="site-report-heading" className="sr-only">
        Site report
      </h2>

      <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[#262B36] bg-[#12151C] px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[#8891A3]">Site audited</p>
          <p className="mt-1 break-all font-mono text-sm text-[#E7E9EE]">{report.origin}</p>
          <p className="mt-1 text-xs text-[#8891A3]">
            {report.pages.length === 1 ? '1 page checked' : `${report.pages.length} pages checked`}
            {report.failed > 0 ? `, ${report.failed} failed` : ''}
            {report.sourceLabel ? `, from ${report.sourceLabel}` : ''}
          </p>
        </div>
        <div className="w-full text-left sm:w-auto sm:text-right">
          {report.siteScore === null ? (
            <span className="inline-block rounded-full bg-[#F0665A]/10 px-3 py-1 text-sm font-semibold text-[#F0665A]">
              No score
            </span>
          ) : (
            <ScoreBadge score={report.siteScore} label="Site score" />
          )}
          <p className="mt-1 text-xs text-[#8891A3]">
            {report.siteScore === null
              ? 'no page could be scored'
              : report.scoreLow === report.scoreHigh
                ? 'every page scored the same'
                : `pages range ${report.scoreLow} to ${report.scoreHigh}`}
          </p>
        </div>
      </div>

      {report.notes.length > 0 && (
        <ul aria-label="About this scan" className="mt-3 space-y-1">
          {report.notes.map((note) => (
            <li key={note} className="text-xs leading-relaxed text-[#E8B44D]">
              {note}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-6">
        <h3 className="text-base font-semibold text-[#E7E9EE]">Issues across the site</h3>
        <p className="mt-1 text-xs text-[#8891A3]">
          One entry per rule, with the pages it fails on. Most repeated first.
        </p>

        {report.issues.length === 0 ? (
          <p className="mt-3 rounded-lg border border-[#4FD1A5]/40 bg-[#4FD1A5]/10 px-4 py-3 text-sm text-[#E7E9EE]">
            No fixable issues were found on the pages that were read.
          </p>
        ) : (
          <ol aria-label="Issues across the site" className="mt-3 space-y-3">
            {report.issues.map((issue) => (
              <li key={issue.id} className="rounded-lg border border-[#262B36] bg-[#12151C] p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-semibold text-[#E7E9EE]">
                    {describeIssue(issue, report.audited)}
                  </h4>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                      SEVERITY_CLASS[issue.severity] ?? SEVERITY_CLASS.low
                    }`}
                  >
                    {issue.severity}
                  </span>
                  {issue.affectsScore ? (
                    <span className="rounded-full border border-[#4FD1A5]/40 bg-[#4FD1A5]/10 px-2 py-0.5 text-[11px] font-semibold text-[#4FD1A5]">
                      +{issue.points} points each
                    </span>
                  ) : (
                    <span className="rounded-full border border-[#262B36] px-2 py-0.5 text-[11px] font-medium text-[#8891A3]">
                      Not scored
                    </span>
                  )}
                </div>

                <p className="mt-2 text-sm leading-relaxed text-[#C4C9D4]">{issue.detail}</p>

                <details className="mt-3">
                  <summary className="cursor-pointer text-xs font-semibold text-[#7C9CFF]">
                    Pages affected ({issue.pageCount}) and an example fix
                  </summary>
                  <ul aria-label={`Pages affected by ${issue.title}`} className="mt-2 space-y-1">
                    {issue.pages.map((page) => (
                      <li key={page} className="break-all font-mono text-xs text-[#8891A3]">
                        {page}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3 overflow-hidden rounded-md border border-[#262B36] bg-[#0B0E14]">
                    <div className="flex items-center justify-between gap-2 border-b border-[#262B36] px-3 py-1.5">
                      <span className="text-[11px] font-medium uppercase tracking-wide text-[#8891A3]">
                        {issue.fixLabel}
                      </span>
                      <CopyButton value={issue.fix} label={issue.title} />
                    </div>
                    <pre className="whitespace-pre-wrap break-words px-3 py-2 font-mono text-xs leading-relaxed text-[#E7E9EE]">
                      <code>{issue.fix}</code>
                    </pre>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-[#8891A3]">
                    The snippet is written for one page. Copy the shape, then put that page&rsquo;s own URL or
                    title in it.
                  </p>
                </details>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="mt-8">
        <h3 className="text-base font-semibold text-[#E7E9EE]">Pages</h3>
        <p className="mt-1 text-xs text-[#8891A3]">
          Every page that was read, with its own score and fix list.
        </p>

        <table className="mt-3 w-full border-collapse text-left text-sm">
          <caption className="sr-only">Audited pages, their scores and fix counts</caption>
          <thead>
            <tr className="text-[11px] uppercase tracking-wide text-[#8891A3]">
              <th scope="col" className="pb-2 pr-2 font-medium">
                Page
              </th>
              <th scope="col" className="pb-2 px-2 font-medium">
                Score
              </th>
              <th scope="col" className="hidden pb-2 px-2 font-medium sm:table-cell">
                Fixes
              </th>
              <th scope="col" className="pb-2 pl-2 text-right font-medium">
                <span className="sr-only">Fix list</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {report.pages.map((page) => {
              const label = page.finalUrl ?? page.url;
              const panelId = `page-fixes-${encodeURIComponent(page.url)}`;
              const isOpen = Boolean(openPages[page.url]);
              return (
                <Fragment key={page.url}>
                  <tr className="border-t border-[#262B36] align-top">
                    <td className="py-2 pr-2">
                      <span className="block break-all font-mono text-xs text-[#E7E9EE]">{label}</span>
                      {page.status === 'failed' && (
                        <span className="mt-1 block text-[11px] text-[#F0665A]">
                          {page.error?.message ?? 'Could not be read.'}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2">
                      {page.status === 'ok' && typeof page.score === 'number' ? (
                        <ScoreBadge score={page.score} label="Score" />
                      ) : (
                        <span className="text-xs font-semibold text-[#F0665A]">Failed</span>
                      )}
                    </td>
                    <td className="hidden py-2 px-2 text-xs text-[#C4C9D4] sm:table-cell">
                      {page.status === 'ok' ? page.issueCount : '-'}
                    </td>
                    <td className="py-2 pl-2 text-right">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-controls={panelId}
                        aria-label={`${isOpen ? 'Hide' : 'Show'} fixes for ${label}`}
                        onClick={() =>
                          setOpenPages((current) => ({ ...current, [page.url]: !current[page.url] }))
                        }
                        className="rounded-md border border-[#262B36] px-2.5 py-1 text-xs font-semibold text-[#E7E9EE] hover:border-[#7C9CFF] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C9CFF]"
                      >
                        {isOpen ? 'Hide' : 'Fixes'}
                      </button>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr>
                      <td colSpan={4} className="pb-4">
                        <div id={panelId}>
                          {page.status === 'ok' ? (
                            <>
                              {page.notes.length > 0 && (
                                <ul className="mb-2 space-y-1">
                                  {page.notes.map((note) => (
                                    <li key={note} className="text-xs leading-relaxed text-[#E8B44D]">
                                      {note}
                                    </li>
                                  ))}
                                </ul>
                              )}
                              <ActionList actions={page.actions} />
                            </>
                          ) : (
                            <p className="rounded-lg border border-[#F0665A]/40 bg-[#F0665A]/10 px-4 py-3 text-sm text-[#E7E9EE]">
                              This page could not be read, so it has no score and no fixes.
                              {page.error?.message ? ` ${page.error.message}` : ''}
                            </p>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {notAuditedCount > 0 && (
        <details className="mt-6 rounded-lg border border-[#262B36] bg-[#12151C] px-4 py-3">
          <summary className="cursor-pointer text-sm font-semibold text-[#E7E9EE]">
            {notAuditedCount} {notAuditedCount === 1 ? 'page was' : 'pages were'} not audited
          </summary>
          <ul aria-label="Excluded pages" className="mt-3 space-y-1">
            {report.excluded.slice(0, MAX_RENDERED_EXCLUDED_PAGES).map((item) => (
              <li key={`${item.url}-${item.reason}`} className="text-xs leading-relaxed text-[#8891A3]">
                <span className="break-all font-mono text-[#C4C9D4]">{item.url}</span>
                {' - '}
                {EXCLUSION_LABELS[item.reason as ExclusionReason] ?? item.reason}
              </li>
            ))}
          </ul>
          {(excludedCount < notAuditedCount || excludedCount > MAX_RENDERED_EXCLUDED_PAGES) && (
            <p className="mt-2 text-[11px] text-[#8891A3]">
              Listing {Math.min(excludedCount, MAX_RENDERED_EXCLUDED_PAGES)} of {excludedCount} pages with reasons; some eligible pages may be collapsed.
            </p>
          )}
        </details>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        {onRecheck && (
          <button
            type="button"
            onClick={onRecheck}
            disabled={rechecking}
            className="rounded-md bg-[#7C9CFF] px-4 py-2 text-sm font-semibold text-[#12151C] disabled:cursor-wait disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C9CFF]"
          >
            {rechecking ? 'Rechecking the site…' : 'Recheck this site'}
          </button>
        )}
        <p className="text-xs text-[#8891A3]">
          {onRecheck
            ? 'Each page counts against the site-page audit limit of 100 per hour. Site reports are saved only when history is enabled.'
            : 'This report is stored as it ran. Re-scan the site from the site form to see it now.'}
        </p>
      </div>
    </section>
  );
}
