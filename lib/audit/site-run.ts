import type { AuditReport } from './report';

/**
 * Auditing several pages from the browser, a few at a time.
 *
 * Discovery returns up to ten URLs; each one is a separate POST to /api/audit,
 * because one serverless call cannot fetch and score ten pages inside its time
 * limit. This module owns the queue: a fixed number of requests in flight,
 * results kept in the order the pages were listed, and a page that fails
 * recorded as a failed row rather than sinking the report.
 */

export type PageOutcome =
  | { url: string; status: 'ok'; report: AuditReport }
  | { url: string; status: 'failed'; error: { code: string | null; message: string } };

export type SiteRunProgress = {
  done: number;
  total: number;
  url: string;
  status: PageOutcome['status'];
  state: 'checking' | 'done' | 'failed';
  elapsedMs: number;
};

export type SiteRunOptions = {
  urls: string[];
  /** Audits one page. Throw to record a failed page. */
  audit: (url: string) => Promise<AuditReport>;
  /** Requests in flight at once. */
  concurrency?: number;
  onProgress?: (progress: SiteRunProgress) => void;
  onStart?: (event: { url: string }) => void;
};

function codeOf(error: unknown): string | null {
  const code = (error as { code?: unknown })?.code;
  return typeof code === 'string' && code ? code : null;
}

function messageOf(error: unknown): string {
  const message = (error as { message?: unknown })?.message;
  return typeof message === 'string' && message ? message : 'The audit failed.';
}

export async function runSiteAudit({
  urls,
  audit,
  concurrency = 3,
  onProgress,
  onStart,
}: SiteRunOptions): Promise<PageOutcome[]> {
  const outcomes: PageOutcome[] = new Array(urls.length);
  const workers = Math.max(1, Math.min(Math.floor(concurrency) || 1, urls.length));
  let next = 0;
  let done = 0;
  const startedAt = Date.now();

  async function worker() {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= urls.length) return;

      const url = urls[index];
      onStart?.({ url });
      let outcome: PageOutcome;
      try {
        outcome = { url, status: 'ok', report: await audit(url) };
      } catch (error) {
        outcome = { url, status: 'failed', error: { code: codeOf(error), message: messageOf(error) } };
      }
      outcomes[index] = outcome;
      done += 1;
      onProgress?.({ done, total: urls.length, url, status: outcome.status, state: outcome.status === 'ok' ? 'done' : 'failed', elapsedMs: Date.now() - startedAt });
    }
  }

  await Promise.all(Array.from({ length: workers }, () => worker()));
  return outcomes;
}

/**
 * Estimate remaining wall-clock time from the observed completion pace.
 * Dividing by concurrency accounts for the parallel workers. This is a rough
 * estimate, not a promise, because page response times can vary widely.
 */
export function estimateRemainingMs(
  completed: number,
  total: number,
  elapsedMs: number,
  concurrency: number,
): number | null {
  if (completed <= 0 || total <= completed || elapsedMs <= 0 || concurrency <= 0) return null;
  const remaining = total - completed;
  // Elapsed time per completed page already reflects concurrent throughput.
  return Math.ceil((elapsedMs / completed) * remaining);
}

export function formatRemainingTime(milliseconds: number | null): string {
  if (milliseconds === null) return 'Estimating time remaining…';
  const minutes = Math.ceil(milliseconds / 60_000);
  if (milliseconds < 60_000) return 'Less than a minute remaining';
  return `About ${minutes} minute${minutes === 1 ? '' : 's'} remaining`;
}
