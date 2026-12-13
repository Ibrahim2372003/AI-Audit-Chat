import { z } from 'zod';
import { runAudit } from '@/lib/audit/run-audit';
import { buildAuditReport } from '@/lib/audit/report';
import { getClientKey, rateLimit } from '@/lib/security/rate-limit';
import { json, STATUS_BY_CODE, siteFetchCodeOf, siteFetchMessageOf } from '@/lib/audit/http';
import { recordPageAudit } from '@/lib/db/history';
import { ensureSession, withSessionCookie } from '@/lib/session/visitor-session';

/**
 * POST /api/audit { url } -> a structured, prioritised single-page report.
 *
 * No model call on this path, by design: the score, the findings and the
 * action list are all deterministic functions of the fetched HTML, so a
 * report never depends on a provider key, quota or outage. The chat assistant
 * (/api/audit-chat) uses the same runner and then adds its own commentary on
 * top; this endpoint stops at the report.
 *
 * Uses an in-memory, hourly bucket separate from chat, with a configurable
 * default of 30 requests per client IP. Site mode uses the sibling
 * /api/site-audit endpoint and its independent 100-request bucket.
 */

export const runtime = 'nodejs';
// The fetch is capped at 8 s inside safeFetchHtml; this is the serverless
// ceiling, kept at the chat route's value.
export const maxDuration = 30;

const MAX_URL_LENGTH = 2048;

const BodySchema = z.object({
  url: z.string().trim().min(1).max(MAX_URL_LENGTH),
});

export async function handleAudit(req: Request, isSitePage = false) {
  const bucket = isSitePage ? 'site-page-audits' : 'single-page-audits';
  const envName = isSitePage ? 'SITE_PAGE_AUDIT_RATE_LIMIT_PER_HOUR' : 'AUDIT_PAGE_RATE_LIMIT_PER_HOUR';
  const defaultLimit = isSitePage ? 100 : 30;
  const configuredLimit = Number(process.env[envName]);
  const maxRequests = Number.isSafeInteger(configuredLimit) && configuredLimit > 0 ? configuredLimit : defaultLimit;
  const limit = rateLimit(`${bucket}:${getClientKey(req)}`, maxRequests);
  if (!limit.ok) {
    return json(
      { error: { code: 'rate_limited', message: `The ${bucket} limit (${maxRequests} per hour) has been reached. It resets at ${limit.resetAt}.` } },
      429,
      { 'Retry-After': String(limit.retryAfterSeconds), 'X-RateLimit-Bucket': bucket, 'X-RateLimit-Reset': limit.resetAt },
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
    const run = await runAudit(parsed.data.url);
    const report = buildAuditReport(run);

    // A site run is saved once, whole, by the browser that assembles it
    // (POST /api/history/audits); the ten page audits behind it are not ten
    // history entries.
    if (isSitePage) return json(report, 200);

    // Saving is best effort by design. With no database configured this
    // returns { enabled: false }, and with a database that is down it returns
    // { saved: false } after a short budget: either way the report below is
    // exactly what it would have been without persistence.
    const session = ensureSession(req);
    const history = await recordPageAudit(session?.visitorId ?? null, report);
    return withSessionCookie(json({ ...report, history }, 200), session);
  } catch (error) {
    const code = siteFetchCodeOf(error);
    if (code) {
      return json({ error: { code, message: siteFetchMessageOf(error, 'The audit failed.') } }, STATUS_BY_CODE[code]);
    }

    // Unexpected: log the error class only, never the page or the URL.
    console.error('[audit] unexpected failure:', (error as Error)?.name ?? 'unknown');
    return json(
      { error: { code: 'internal_error', message: 'The audit failed unexpectedly. Try again.' } },
      500,
    );
  }
}

export function POST(req: Request) {
  return handleAudit(req, false);
}
