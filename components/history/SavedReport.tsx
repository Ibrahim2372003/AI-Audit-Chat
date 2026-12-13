'use client';

import { AuditReport as AuditReportView } from '@/components/audit/AuditReport';
import { SiteReport as SiteReportView } from '@/components/audit/SiteReport';
import type { AuditReport } from '@/lib/audit/report';
import type { SiteReport } from '@/lib/audit/site-report';
import type { SavedAuditRecord } from '@/lib/db/history-store';

/**
 * A report read back from history.
 *
 * The same components the live pages use, so a saved report cannot drift from
 * a fresh one, with the recheck button left out: there is no fetch to run here.
 * The stored JSON is rendered as-is, which is the point of storing the report
 * rather than the inputs: what the visitor sees is what they saw then.
 */
export function SavedReport({ audit }: { audit: SavedAuditRecord }) {
  if (audit.kind === 'site') {
    return <SiteReportView report={audit.report as SiteReport} />;
  }
  return <AuditReportView report={audit.report as AuditReport} />;
}
