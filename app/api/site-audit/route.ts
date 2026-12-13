import { handleAudit } from '../audit/route';

export const runtime = 'nodejs';
export const maxDuration = 30;

/** Public site-mode page-audit endpoint, with a separate site-page rate-limit bucket. */
export function POST(req: Request) {
  return handleAudit(req, true);
}
