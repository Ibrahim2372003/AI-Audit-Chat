import { z } from 'zod';
import { runAudit } from '@/lib/audit/run-audit';
import { buildAuditReport } from '@/lib/audit/report';
import { getClientKey, rateLimit } from '@/lib/security/rate-limit';
import { json, STATUS_BY_CODE, siteFetchCodeOf, siteFetchMessageOf } from '@/lib/audit/http';

/**
 * POST /api/audit  { url }  ->  a structured, prioritised report.
 *
 * No model call on this path, by design: the score, the findings and the
 * action list are all deterministic functions of the fetched HTML, so a
 * report never depends on a provider key, quota or outage. The chat assistant
 * (/api/audit-chat) uses the same runner and then adds its own commentary on
 * top; this endpoint stops at the report.
 *
 * Same request limits as the chat route: the same in-memory limiter and the
 * same 20-per-hour-per-IP ceiling, in its own bucket so a report does not eat
 * the conversation's budget.
 */

export const runtime = 'nodejs';
// The fetch is capped at 8 s inside safeFetchHtml; this is the serverless
// ceiling, kept at the chat route's value.
export const maxDuration = 30;

const MAX_URL_LENGTH = 2048;

const BodySchema = z.object({
  url: z.string().trim().min(1).max(MAX_URL_LENGTH),
});

export async function POST(req: Request) {
  const limit = rateLimit(`audit:${getClientKey(req)}`);
  if (!limit.ok) {
    return json(
      { error: { code: 'rate_limited', message: 'Too many audits from here. Try again shortly.' } },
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
    const run = await runAudit(parsed.data.url);
    return json(buildAuditReport(run), 200);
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
