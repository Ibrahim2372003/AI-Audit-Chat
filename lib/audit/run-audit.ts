import { findSiteFetchError } from '../ai/errors';
import {
  boundFindings,
  boundTags,
  extractMetaTags,
  scoreTags,
  type Finding,
  type MetaTags,
} from '../ai/tools/meta-extract';
import { safeFetchHtml } from '../security/safe-fetch';

/**
 * runAudit: the one place a URL is fetched, parsed and scored.
 *
 * Two callers share it so they can never drift apart:
 *  - the chat tool (lib/ai/tools/fetch-meta-tags.ts), where the model decides
 *    what to do with the result;
 *  - the URL-only report endpoint (app/api/audit/route.ts), which makes no
 *    model call at all.
 *
 * Everything below this line is deterministic: same HTML in, same score and
 * findings out. No provider, no key, no network beyond the audited page.
 */

export type AuditRun = {
  /** The URL as the caller asked for it. */
  url: string;
  /** The URL actually read, after redirects. */
  finalUrl: string;
  fetchedAt: string;
  /** True when the page was bigger than the 2 MiB body cap and got cut. */
  truncated: boolean;
  score: number;
  tags: MetaTags;
  findings: Finding[];
};

export type RunAuditDeps = {
  fetchHtml?: typeof safeFetchHtml;
  log?: (message: string, fields: Record<string, unknown>) => void;
};

export async function runAudit(rawUrl: string, deps: RunAuditDeps = {}): Promise<AuditRun> {
  const fetchHtml = deps.fetchHtml ?? safeFetchHtml;
  const log = deps.log ?? ((message, fields) => console.warn(message, fields));

  let html: string;
  let finalUrl: string;
  let truncated: boolean;
  try {
    ({ html, finalUrl, truncated } = await fetchHtml(rawUrl));
  } catch (error) {
    const site = findSiteFetchError(error);
    if (site) {
      // Server log only: host (not the full URL/query), code, and diagnostic detail.
      log('[audit] site fetch failed', {
        code: site.code,
        host: hostOf(rawUrl),
        detail: site.detail,
      });
    }
    // Never swallowed: the caller decides how to report it, and a failed fetch
    // never produces a score.
    throw error;
  }

  // Score and findings are computed from the FULL extracted values, so scores and
  // measurements (e.g. the true title length) are exact. Only then is everything that
  // leaves this module bounded: it is shown in the UI, handed to the chat model, and
  // fed to the suggestions prompt, so one hostile page must not be able to inflate any
  // of them.
  const fullTags = extractMetaTags(html);
  const { score, findings } = scoreTags(fullTags);

  return {
    url: rawUrl,
    finalUrl,
    fetchedAt: new Date().toISOString(),
    truncated,
    score,
    tags: boundTags(fullTags),
    findings: boundFindings(findings),
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'invalid-url';
  }
}
