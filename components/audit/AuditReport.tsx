'use client';

import type { AuditReport as AuditReportData } from '@/lib/audit/report';
import { MetaTagsFindingsCard } from '../chat/tool-parts/MetaTagsFindingsCard';
import { ActionList } from './ActionList';

type Props = {
  report: AuditReportData;
  /** Omitted when the report is read back from history: there is no page to re-fetch there. */
  onRecheck?: () => void;
  rechecking?: boolean;
};

/**
 * The report: score first, then what to change in what order, then the raw
 * checklist. The checklist reuses the chat's findings card, so the same
 * pass/fail table and the same optional AI-suggestion action appear here
 * without a second implementation.
 */
export function AuditReport({ report, onRecheck, rechecking = false }: Props) {
  const { score, summary } = report;
  const scoreColor = score >= 80 ? '#4FD1A5' : score >= 50 ? '#E8B44D' : '#F0665A';
  const passed = report.findings.filter((finding) => finding.pass).length;

  return (
    <section aria-labelledby="report-heading" className="mt-8">
      <h2 id="report-heading" className="sr-only">
        Audit report
      </h2>

      <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[#262B36] bg-[#12151C] px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-[#8891A3]">
            Audited page
          </p>
          <p className="mt-1 break-all font-mono text-sm text-[#E7E9EE]">{report.finalUrl}</p>
        </div>
        <div className="text-right">
          <span
            className="inline-block rounded-full px-3 py-1 text-sm font-semibold"
            style={{ color: scoreColor, backgroundColor: `${scoreColor}1A` }}
            aria-label={`Score ${score} out of 100`}
          >
            {score}/100
          </span>
          <p className="mt-1 text-xs text-[#8891A3]">
            {passed} of {report.findings.length} checks passed
          </p>
        </div>
      </div>

      {report.notes.length > 0 && (
        <ul className="mt-3 space-y-1">
          {report.notes.map((note) => (
            <li key={note} className="text-xs leading-relaxed text-[#E8B44D]">
              {note}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-6 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-[#E7E9EE]">
          {summary.total === 0
            ? 'No fixes needed'
            : `${summary.total} ${summary.total === 1 ? 'fix' : 'fixes'}, in this order`}
        </h3>
        {summary.pointsAvailable > 0 && (
          <p className="text-xs text-[#8891A3]">
            Up to {summary.pointsAvailable} more points on the score
          </p>
        )}
      </div>

      <div className="mt-3">
        <ActionList actions={report.actions} />
      </div>

      <details className="mt-6 rounded-lg border border-[#262B36] bg-[#12151C] px-4 py-3">
        <summary className="cursor-pointer text-sm font-semibold text-[#E7E9EE]">
          Every check ({passed}/{report.findings.length} passed)
        </summary>
        <div className="mt-3">
          <MetaTagsFindingsCard result={report} />
        </div>
      </details>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        {onRecheck && (
          <button
            type="button"
            onClick={onRecheck}
            disabled={rechecking}
            className="rounded-md bg-[#7C9CFF] px-4 py-2 text-sm font-semibold text-[#12151C] disabled:cursor-wait disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C9CFF]"
          >
            {rechecking ? 'Rechecking…' : 'Recheck this page'}
          </button>
        )}
        <p className="text-xs text-[#8891A3]">
          {onRecheck
            ? 'Rechecking fetches the page again and rebuilds the report from what it returns. Reports are saved only when history is enabled.'
            : 'This report is stored as it ran. Recheck the page from the audit form to see it now.'}
        </p>
      </div>
    </section>
  );
}
