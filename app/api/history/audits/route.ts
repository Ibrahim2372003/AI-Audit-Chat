import { z } from 'zod';

import { json } from '@/lib/audit/http';
import { getClientKey, rateLimit } from '@/lib/security/rate-limit';
import { recordSiteAudit } from '@/lib/db/history';
import { ensureSession, withSessionCookie } from '@/lib/session/visitor-session';
import type { SiteReport } from '@/lib/audit/site-report';

/**
 * POST /api/history/audits { kind: "site", report } -> saved, or not.
 *
 * A site run is assembled in the browser from ten separate /api/site-audit
 * responses, so the finished report is what gets saved, and it is saved here
 * rather than in the page-audit route (which would otherwise store ten
 * fragments of the same run).
 *
 * The body is the visitor's own data, and the session cookie is the only
 * identity involved, so the checks here are about size and shape, not trust in
 * a client-supplied id: the visitor id comes from the signed cookie and a
 * `visitorId` in the body is ignored.
 */

export const runtime = 'nodejs';
export const maxDuration = 30;

/** A ten-page report with every action is tens of kilobytes; this is slack. */
const MAX_BODY_BYTES = 256 * 1024;

const BodySchema = z.object({
  kind: z.literal('site'),
  report: z
    .object({
      siteUrl: z.string().min(1).max(2048),
      siteScore: z.number().int().min(0).max(100).nullable(),
      audited: z.number().int().min(0).max(100),
    })
    // The rest of the report is stored as-is: it is the JSON the UI rendered.
    .passthrough(),
});

export async function POST(req: Request) {
  const limit = rateLimit(`history-writes:${getClientKey(req)}`, 60);
  if (!limit.ok) {
    return json(
      { error: { code: 'rate_limited', message: 'Too many saves. Try again shortly.' } },
      429,
      { 'Retry-After': String(limit.retryAfterSeconds) },
    );
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) {
    return json({ error: { code: 'bad_request', message: 'That report is too large to save.' } }, 413);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return json({ error: { code: 'bad_request', message: 'Send the report as JSON.' } }, 400);
  }

  const parsed = BodySchema.safeParse(payload);
  if (!parsed.success) {
    return json({ error: { code: 'bad_request', message: 'A site report is required.' } }, 400);
  }

  const session = ensureSession(req);
  const history = await recordSiteAudit(session?.visitorId ?? null, parsed.data.report as unknown as SiteReport);

  return withSessionCookie(json({ history }, 200), session);
}
