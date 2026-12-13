import { tool } from 'ai';
import { z } from 'zod';
import { runAudit, type RunAuditDeps } from '../../audit/run-audit';

/**
 * fetchMetaTags
 * -------------
 * The chat's view of the audit runner (lib/audit/run-audit.ts): fetch a URL,
 * extract the SEO-relevant meta tags, score them, and hand the result back as
 * a typed tool part the UI renders (see MetaTagsToolPart.tsx).
 *
 * The fetching, parsing, scoring and bounding all live in the shared runner,
 * so this tool and the URL-only report endpoint (/api/audit) can never drift
 * apart.
 */
export const fetchMetaTags = tool({
  description:
    'Fetch a URL and extract its SEO meta tags (title, description, canonical, ' +
    'robots, Open Graph, Twitter card) plus a 0-100 completeness score. Call this ' +
    'whenever the user asks to audit, check, or scan a specific URL, before commenting on it.',
  inputSchema: z.object({
    url: z
      .string()
      .url()
      .describe('Full URL including protocol, e.g. https://example.com'),
  }),
  execute: ({ url }) => runFetchMetaTags(url),
});

/**
 * The tool body, exported so it can be tested with an injected fetcher.
 *
 * All network access goes through safeFetchHtml (SSRF-guarded, bounded). A
 * website failure is rethrown as the typed SiteFetchError it already is: the
 * AI SDK turns that into the tool's `output-error` state, and the route's
 * onError recognises it (lib/ai/errors.ts) and forwards its user-safe message
 * instead of an AI-provider error code. Failures are never swallowed and a
 * failed fetch never produces a score.
 */
export async function runFetchMetaTags(url: string, deps: RunAuditDeps = {}) {
  return runAudit(url, deps);
}
