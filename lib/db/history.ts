import type { AuditReport } from '@/lib/audit/report';
import type { SiteReport } from '@/lib/audit/site-report';

import { getPrismaClient, historyConfigured } from './client';
import { createPrismaStore } from './prisma-store';
import type {
  ChatTurn,
  ChatTurnInput,
  HistoryStore,
  SavedAuditRecord,
  SavedAuditSummary,
  SaveAuditInput,
} from './history-store';

/**
 * The app-facing history API, and the one place that decides what happens when
 * there is no database.
 *
 * The rule this module exists to enforce: history never breaks an audit. Every
 * function here returns a value, never throws, and gives up after
 * DB_BUDGET_MS so a database that is slow or unreachable cannot hold a request
 * open. Callers get `enabled: false` when history is switched off and
 * `ok: false` when it is switched on but the database did not answer; both are
 * ordinary outcomes the UI has copy for.
 */

/** A database that stops answering must never hold a request open. */
const DB_BUDGET_MS = 3000;

/** The result of a write: whether it happened, and the row's id when it did. */
export type HistoryStamp = {
  enabled: boolean;
  saved: boolean;
  id: string | null;
};

/** The result of a read: switched off, answered, or did not answer. */
export type HistoryRead<T> = {
  enabled: boolean;
  ok: boolean;
  value: T;
};

/**
 * Tests pass a store (or `null` for "no database") to exercise the rules
 * without Postgres. Production passes nothing and gets the real one.
 */
export type HistoryDeps = { store?: HistoryStore | null };

function resolveStore(deps?: HistoryDeps): HistoryStore | null {
  if (deps) return deps.store ?? null;
  if (!historyConfigured()) return null;
  const prisma = getPrismaClient();
  return prisma ? createPrismaStore(prisma) : null;
}

async function attempt<T>(
  work: () => Promise<T>,
  fallback: T,
  label: string,
): Promise<{ ok: boolean; value: T }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    const value = await Promise.race<T>([
      work(),
      new Promise<T>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          resolve(fallback);
        }, DB_BUDGET_MS);
      }),
    ]);
    if (timedOut) {
      console.warn(`[history] ${label} did not answer within ${DB_BUDGET_MS}ms; continuing without history.`);
      return { ok: false, value: fallback };
    }
    return { ok: true, value };
  } catch (error) {
    // The error's name only: never the URL, the visitor id, or the driver's
    // own message, which can carry host names.
    console.warn(`[history] ${label} failed (${(error as Error)?.name ?? 'unknown'}); continuing without history.`);
    return { ok: false, value: fallback };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** True when a database and a cookie secret are configured. */
export function historyEnabled(): boolean {
  return historyConfigured();
}

async function recordAudit(
  visitorId: string | null,
  input: Omit<SaveAuditInput, 'visitorId'>,
  deps?: HistoryDeps,
): Promise<HistoryStamp> {
  const store = resolveStore(deps);
  if (!store) return { enabled: false, saved: false, id: null };
  if (!visitorId) return { enabled: true, saved: false, id: null };

  const result = await attempt(
    async () => {
      await store.touchVisitor(visitorId);
      return store.saveAudit({ ...input, visitorId });
    },
    null,
    'saving an audit',
  );

  return {
    enabled: true,
    saved: Boolean(result.ok && result.value),
    id: result.ok && result.value ? result.value.id : null,
  };
}

/** Saves a single-page report. Never throws. */
export function recordPageAudit(
  visitorId: string | null,
  report: AuditReport,
  deps?: HistoryDeps,
): Promise<HistoryStamp> {
  return recordAudit(
    visitorId,
    {
      kind: 'page',
      url: report.url,
      finalUrl: report.finalUrl,
      score: typeof report.score === 'number' ? report.score : null,
      pageCount: null,
      report,
    },
    deps,
  );
}

/** Saves a whole-site report. Never throws. */
export function recordSiteAudit(
  visitorId: string | null,
  report: SiteReport,
  deps?: HistoryDeps,
): Promise<HistoryStamp> {
  return recordAudit(
    visitorId,
    {
      kind: 'site',
      url: report.siteUrl,
      finalUrl: null,
      score: typeof report.siteScore === 'number' ? report.siteScore : null,
      pageCount: typeof report.audited === 'number' ? report.audited : null,
      report,
    },
    deps,
  );
}

/** Appends (or updates) the visitor's chat turns. Never throws. */
export async function recordChatTurns(
  visitorId: string | null,
  turns: ChatTurnInput[],
  deps?: HistoryDeps,
): Promise<HistoryStamp> {
  const store = resolveStore(deps);
  if (!store) return { enabled: false, saved: false, id: null };
  if (!visitorId || turns.length === 0) return { enabled: true, saved: false, id: null };

  const result = await attempt(
    async () => {
      await store.touchVisitor(visitorId);
      await store.saveChatTurns(visitorId, turns);
      return true;
    },
    false,
    'saving the chat transcript',
  );

  return { enabled: true, saved: result.ok && result.value, id: null };
}

/** The visitor's own audits, newest first. Never throws. */
export async function listVisitorAudits(
  visitorId: string | null,
  limit = 50,
  deps?: HistoryDeps,
): Promise<HistoryRead<SavedAuditSummary[]>> {
  const store = resolveStore(deps);
  if (!store) return { enabled: false, ok: false, value: [] };
  if (!visitorId) return { enabled: true, ok: true, value: [] };

  const result = await attempt(() => store.listAudits(visitorId, limit), [], 'reading the audit list');
  return { enabled: true, ok: result.ok, value: result.value };
}

/** One saved audit, only if it belongs to this visitor. Never throws. */
export async function getVisitorAudit(
  visitorId: string | null,
  id: string,
  deps?: HistoryDeps,
): Promise<HistoryRead<SavedAuditRecord | null>> {
  const store = resolveStore(deps);
  if (!store) return { enabled: false, ok: false, value: null };
  if (!visitorId) return { enabled: true, ok: true, value: null };

  const result = await attempt(() => store.getAudit(visitorId, id), null, 'reading a saved audit');
  return { enabled: true, ok: result.ok, value: result.value };
}

/** The visitor's own chat transcript, oldest first. Never throws. */
export async function listVisitorChatTurns(
  visitorId: string | null,
  limit = 100,
  deps?: HistoryDeps,
): Promise<HistoryRead<ChatTurn[]>> {
  const store = resolveStore(deps);
  if (!store) return { enabled: false, ok: false, value: [] };
  if (!visitorId) return { enabled: true, ok: true, value: [] };

  const result = await attempt(() => store.listChatTurns(visitorId, limit), [], 'reading the chat transcript');
  return { enabled: true, ok: result.ok, value: result.value };
}
