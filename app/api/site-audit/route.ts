import { handleAudit } from '../audit/route';

export const runtime = 'nodejs';
export const maxDuration = 30;

/** Site mode's page-audit endpoint, with a separate server-selected bucket. */
export function POST(req: Request) {
  return handleAudit(req, true);
}
