import {
  getVisitorAudit,
  listVisitorAudits,
  listVisitorChatTurns,
  type HistoryDeps,
} from '@/lib/db/history';
import type { ChatTurn, SavedAuditRecord, SavedAuditSummary } from '@/lib/db/history-store';

/**
 * Everything the history pages need, in one call per page.
 *
 * Three states, and the pages have copy for each:
 *   enabled: false  history is switched off (no database configured)
 *   ok: false       switched on, but the database did not answer
 *   ok: true        answered; the lists may still be empty
 */

export type HistoryView = {
  enabled: boolean;
  ok: boolean;
  audits: SavedAuditSummary[];
  turns: ChatTurn[];
};

export type SavedAuditView = {
  enabled: boolean;
  ok: boolean;
  audit: SavedAuditRecord | null;
};

export async function loadHistoryView(
  visitorId: string | null,
  deps?: HistoryDeps,
): Promise<HistoryView> {
  const [audits, turns] = await Promise.all([
    listVisitorAudits(visitorId, 50, deps),
    listVisitorChatTurns(visitorId, 100, deps),
  ]);

  return {
    enabled: audits.enabled,
    ok: audits.ok && turns.ok,
    audits: audits.value,
    turns: turns.value,
  };
}

export async function loadSavedAuditView(
  visitorId: string | null,
  id: string,
  deps?: HistoryDeps,
): Promise<SavedAuditView> {
  const result = await getVisitorAudit(visitorId, id, deps);
  return { enabled: result.enabled, ok: result.ok, audit: result.value };
}
