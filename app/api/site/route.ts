import { z } from 'zod';
import { discoverSite } from '@/lib/audit/discover';
import { getClientKey, rateLimit } from '@/lib/security/rate-limit';
import { json, STATUS_BY_CODE, siteFetchCodeOf, siteFetchMessageOf } from '@/lib/audit/http';

/**
 * POST /api/site  { url }  ->  the pages worth auditing, and why the rest were left out.
 *
 * Discovery only: it reads a sitemap, a sitemap index, a sitemap declared in
 * robots.txt, or the homepage's own links, and returns at most ten normalised
 * URLs. It does not fetch or score any of them. The browser does that through
 * /api/audit, a few at a time, because ten page fetches in one serverless
 * request would run past the function's time limit.
 *
 * Its own rate-limit bucket, so a scan does not spend the page audits' budget:
 * one scan is one request here, and the ten page audits it leads to are what
 * count against /api/audit's limit.
 */

export const runtime = 'nodejs';
// Several small text fetches, each capped at 5 s inside safeFetchText.
export const maxDuration = 30;

const MAX_URL_LENGTH = 2048;

const BodySchema = z.object({
  url: z.string().trim().min(1).max(MAX_URL_LENGTH),
});

export async function POST(req: Request) {
  const limit = rateLimit(`site:${getClientKey(req)}`);
  if (!limit.ok) {
    return json(
      { error: { code: 'rate_limited', message: 'Too many site scans from here. Try again shortly.' } },
      429,
      { 'Retry-After': String(limit.retryAfterSeconds) },
    );
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return json({ error: { code: 'bad_request', message: 'Send JSON like {"url":"https://example.com"}.' } }, 400);
  }

  const parsed = BodySchema.safeParse(payload);
  if (!parsed.success) {
    return json({ error: { code: 'bad_request', message: 'A url field is required.' } }, 400);
  }

  try {
    const discovery = await discoverSite(parsed.data.url);
    return json(discovery, 200);
  } catch (error) {
    const code = siteFetchCodeOf(error);
    if (code) {
      return json(
        { error: { code, message: siteFetchMessageOf(error, 'The site scan failed.') } },
        STATUS_BY_CODE[code],
      );
    }

    // Unexpected: log the error class only, never the page or the URL.
    console.error('[site] unexpected failure:', (error as Error)?.name ?? 'unknown');
    return json(
      { error: { code: 'internal_error', message: 'The site scan failed unexpectedly. Try again.' } },
      500,
    );
  }
}
