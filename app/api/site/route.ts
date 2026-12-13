import { z } from 'zod';
import { discoverSite } from '@/lib/audit/discover';
import { getClientKey, rateLimit } from '@/lib/security/rate-limit';
import { json, STATUS_BY_CODE, siteFetchCodeOf, siteFetchMessageOf } from '@/lib/audit/http';

/**
 * POST /api/site { url } -> the bounded list of eligible pages and exclusions.
 *
 * Discovery only: it reads a sitemap, a sitemap index, a sitemap declared in
 * robots.txt, or the homepage's own links. It does not audit or score any
 * pages. The browser lets the user choose up to ten and sends each selected
 * page through /api/site-audit, because one serverless request cannot score
 * ten pages inside its time limit.
 *
 * Its own cheap rate-limit bucket: discovery is one request here, separate
 * from the individual site-page audits that follow.
 */

export const runtime = 'nodejs';
// Several small text fetches, each capped at 5 s inside safeFetchText.
export const maxDuration = 30;

const MAX_URL_LENGTH = 2048;

const BodySchema = z.object({
  url: z.string().trim().min(1).max(MAX_URL_LENGTH),
});

export async function POST(req: Request) {
  const configuredLimit = Number(process.env.SITE_DISCOVERY_RATE_LIMIT_PER_HOUR);
  const maxRequests = Number.isSafeInteger(configuredLimit) && configuredLimit > 0 ? configuredLimit : 10;
  const limit = rateLimit(`site-discovery:${getClientKey(req)}`, maxRequests);
  if (!limit.ok) {
    return json(
      { error: { code: 'rate_limited', message: `The site-discovery limit (${maxRequests} per hour) has been reached. It resets at ${limit.resetAt}.` } },
      429,
      { 'Retry-After': String(limit.retryAfterSeconds), 'X-RateLimit-Bucket': 'site-discovery', 'X-RateLimit-Reset': limit.resetAt },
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
