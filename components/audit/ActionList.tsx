import type { AuditAction, ActionSeverity } from '@/lib/audit/report';
import { CopyButton } from './CopyButton';

const SEVERITY_STYLE: Record<ActionSeverity, { label: string; className: string }> = {
  critical: { label: 'Critical', className: 'border-[#F0665A]/50 bg-[#F0665A]/10 text-[#F0665A]' },
  high: { label: 'High', className: 'border-[#E8B44D]/50 bg-[#E8B44D]/10 text-[#E8B44D]' },
  medium: { label: 'Medium', className: 'border-[#7C9CFF]/50 bg-[#7C9CFF]/10 text-[#AFC1FF]' },
  low: { label: 'Low', className: 'border-[#262B36] bg-[#12151C] text-[#8891A3]' },
};

/**
 * The prioritised fix list: highest severity first, then whatever is worth
 * the most of the score. Each item carries the exact snippet to paste, and
 * says whether it moves the 0-100 score or is reported without scoring.
 */
export function ActionList({ actions }: { actions: AuditAction[] }) {
  if (actions.length === 0) {
    return (
      <p className="rounded-lg border border-[#4FD1A5]/40 bg-[#4FD1A5]/10 px-4 py-3 text-sm text-[#E7E9EE]">
        Nothing to fix in the checks below. Every scored tag is present and no
        blocking robots directive was found.
      </p>
    );
  }

  return (
    <ol aria-label="Fixes in priority order" className="space-y-3">
      {actions.map((action, index) => {
        const severity = SEVERITY_STYLE[action.severity];
        return (
          <li
            key={action.id}
            className="rounded-lg border border-[#262B36] bg-[#12151C] p-4"
          >
            <div className="flex items-start gap-3">
              <span
                aria-hidden="true"
                className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#262B36] text-xs font-semibold text-[#8891A3]"
              >
                {index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-[#E7E9EE]">{action.title}</h3>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${severity.className}`}
                  >
                    {severity.label}
                  </span>
                  {action.affectsScore ? (
                    <span className="rounded-full border border-[#4FD1A5]/40 bg-[#4FD1A5]/10 px-2 py-0.5 text-[11px] font-semibold text-[#4FD1A5]">
                      +{action.points} points
                    </span>
                  ) : (
                    <span className="rounded-full border border-[#262B36] px-2 py-0.5 text-[11px] font-medium text-[#8891A3]">
                      Not scored
                    </span>
                  )}
                </div>

                <p className="mt-2 text-sm leading-relaxed text-[#C4C9D4]">{action.detail}</p>

                <div className="mt-3 overflow-hidden rounded-md border border-[#262B36] bg-[#0B0E14]">
                  <div className="flex items-center justify-between gap-2 border-b border-[#262B36] px-3 py-1.5">
                    <span className="text-[11px] font-medium uppercase tracking-wide text-[#8891A3]">
                      {action.fixLabel}
                    </span>
                    <CopyButton value={action.fix} label={action.title} />
                  </div>
                  <pre className="whitespace-pre-wrap break-words px-3 py-2 font-mono text-xs leading-relaxed text-[#E7E9EE]">
                    <code>{action.fix}</code>
                  </pre>
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
