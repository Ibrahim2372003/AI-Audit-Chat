import { z } from 'zod';
import { runAudit } from '@/lib/audit/run-audit';
import { buildAuditReport } from '@/lib/audit/report';
import { getClientKey, rateLimit } from '@/lib/security/rate-limit';
import type { SiteFetchErrorCode } from '@/lib/security/site-fetch-error';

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

/**
 * Status codes are part of the contract: the UI tells "your URL is wrong"
 * (400/422) apart from "that site did not answer" (502/504) apart from
 * "slow down" (429). The message is the site-fetch error's own user-safe
 * copy, which never contains addresses, ports, stacks or raw network text.
 */
const STATUS_BY_CODE: Record<SiteFetchErrorCode, number> = {
  invalid_url: 400,
  blocked_destination: 422,
  not_html: 415,
  http_error: 502,
  dns_failed: 502,
  network_error: 502,
  bad_response: 502,
  too_many_redirects: 502,
  timeout: 504,
};

function json(body: unknown, status: number, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

function siteFetchCodeOf(error: unknown): SiteFetchErrorCode | null {
  // Duck-typed, so detection survives bundling that duplicates the error
  // module (the same reason lib/ai/errors.ts checks the brand property).
  const code = (error as { siteFetchCode?: unknown })?.siteFetchCode;
  return typeof code === 'string' && code in STATUS_BY_CODE ? (code as SiteFetchErrorCode) : null;
}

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
      const message =
        typeof (error as Error).message === 'string' && (error as Error).message
          ? (error as Error).message
          : 'The audit failed.';
      return json({ error: { code, message } }, STATUS_BY_CODE[code]);
    }

    // Unexpected: log the error class only, never the page or the URL.
    console.error('[audit] unexpected failure:', (error as Error)?.name ?? 'unknown');
    return json(
      { error: { code: 'internal_error', message: 'The audit failed unexpectedly. Try again.' } },
      500,
    );
  }
}
