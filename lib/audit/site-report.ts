import type { ActionSeverity, AuditAction } from './report';
import type { Discovery, DiscoverySource, ExcludedPage, ExclusionReason } from './discovery-types';
import { SOURCE_LABELS } from './discovery-types';
import type { PageOutcome } from './site-run';

/**
 * Ten page reports, one site report.
 *
 * The maths is deliberately plain and stated on screen: the site score is the
 * average of the pages that answered, rounded, and pages that failed are shown
 * as failed instead of counting as zero. A site where 3 of 10 pages 404s is
 * not "a 70"; it is "7 pages read, 3 could not be read", and the number covers
 * the 7.
 *
 * Issues are grouped by rule id across pages, which is the thing a single-page
 * report cannot show: a missing meta description on 7 of 10 pages is one fix
 * in a layout or CMS, not seven unrelated problems.
 */

export type SitePageRow = {
  url: string;
  finalUrl: string | null;
  status: PageOutcome['status'];
  /** null when the page failed: a failed page has no score, not a zero. */
  score: number | null;
  issueCount: number;
  passed: number;
  total: number;
  /** That page's own prioritised fix list, for the expandable row. */
  actions: AuditAction[];
  notes: string[];
  error: { code: string | null; message: string } | null;
};

export type SiteIssueGroup = {
  /** The scoring rule this group comes from, e.g. "missing-description". */
  id: string;
  title: string;
  severity: ActionSeverity;
  affectsScore: boolean;
  points: number;
  pageCount: number;
  /** The pages this rule fails on, as final URLs. */
  pages: string[];
  detail: string;
  fix: string;
  fixLabel: string;
};

export type SiteReport = {
  siteUrl: string;
  origin: string;
  source: DiscoverySource | null;
  sourceLabel: string | null;
  generatedAt: string;
  /** Pages that answered and were scored. */
  audited: number;
  /** Pages that could not be read. */
  failed: number;
  /** Candidate URLs not audited, including exclusions and pages not selected. */
  notAuditedCount: number;
  /** Mean of the scores that exist, rounded; null when no page answered. */
  siteScore: number | null;
  scoreLow: number | null;
  scoreHigh: number | null;
  pages: SitePageRow[];
  issues: SiteIssueGroup[];
  excluded: ExcludedPage[];
  excludedCounts: Partial<Record<ExclusionReason, number>>;
  notes: string[];
};

const SEVERITY_RANK: Record<ActionSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export type BuildSiteReportInput = {
  discovery: Discovery;
  outcomes: PageOutcome[];
  generatedAt?: string;
};

function rowOf(outcome: PageOutcome): SitePageRow {
  if (outcome.status === 'failed') {
    return {
      url: outcome.url,
      finalUrl: null,
      status: 'failed',
      score: null,
      issueCount: 0,
      passed: 0,
      total: 0,
      actions: [],
      notes: [],
      error: outcome.error,
    };
  }

  const { report } = outcome;
  return {
    url: outcome.url,
    finalUrl: report.finalUrl,
    status: 'ok',
    score: report.score,
    issueCount: report.actions.length,
    passed: report.findings.filter((finding) => finding.pass).length,
    total: report.findings.length,
    actions: report.actions,
    notes: report.notes,
    error: null,
  };
}

function groupIssues(pages: SitePageRow[]): SiteIssueGroup[] {
  const groups = new Map<string, SiteIssueGroup>();

  for (const page of pages) {
    if (page.status !== 'ok') continue;
    const label = page.finalUrl ?? page.url;
    for (const action of page.actions) {
      const existing = groups.get(action.id);
      if (existing) {
        if (!existing.pages.includes(label)) {
          existing.pages.push(label);
          existing.pageCount += 1;
        }
        continue;
      }
      groups.set(action.id, {
        id: action.id,
        title: action.title,
        severity: action.severity,
        affectsScore: action.affectsScore,
        points: action.points,
        pageCount: 1,
        pages: [label],
        detail: action.detail,
        fix: action.fix,
        fixLabel: action.fixLabel,
      });
    }
  }

  return Array.from(groups.values()).sort((a, b) => {
    if (b.pageCount !== a.pageCount) return b.pageCount - a.pageCount;
    const bySeverity = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (bySeverity !== 0) return bySeverity;
    if (b.points !== a.points) return b.points - a.points;
    return a.id.localeCompare(b.id);
  });
}

/** "Add a meta description on 7 of 10 pages". */
export function describeIssue(group: SiteIssueGroup, auditedPages: number): string {
  const pages = auditedPages === 1 ? '1 page' : `${auditedPages} pages`;
  return `${group.title} on ${group.pageCount} of ${pages}`;
}

export function buildSiteReport({
  discovery,
  outcomes,
  generatedAt,
}: BuildSiteReportInput): SiteReport {
  const pages = outcomes.map(rowOf);
  const scored = pages.filter((page) => page.status === 'ok' && typeof page.score === 'number');
  const audited = scored.length;
  const failed = pages.length - audited;

  const scores = scored.map((page) => page.score as number);
  const siteScore =
    scores.length === 0 ? null : Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length);

  const notes = [...discovery.notes];
  if (failed > 0) {
    notes.push(
      failed === 1
        ? '1 page could not be read, so it is listed as failed and is not part of the site score.'
        : `${failed} pages could not be read, so they are listed as failed and are not part of the site score.`,
    );
  }
  if (audited > 1 && scores.some((score) => score !== siteScore)) {
    notes.push(
      `Pages differ by up to ${Math.max(...scores) - Math.min(...scores)} points; the site score is their average, so a page far off the others is worth opening below.`,
    );
  }

  return {
    siteUrl: discovery.siteUrl,
    origin: discovery.origin,
    source: discovery.source,
    sourceLabel: discovery.source ? SOURCE_LABELS[discovery.source] : null,
    generatedAt: generatedAt ?? new Date().toISOString(),
    audited,
    failed,
    notAuditedCount: Math.max(0, discovery.considered - outcomes.length + Object.values(discovery.excludedCounts).reduce((sum, value) => sum + (value ?? 0), 0)),
    siteScore,
    scoreLow: scores.length ? Math.min(...scores) : null,
    scoreHigh: scores.length ? Math.max(...scores) : null,
    pages,
    issues: groupIssues(pages),
    excluded: discovery.excluded,
    excludedCounts: discovery.excludedCounts,
    notes,
  };
}
