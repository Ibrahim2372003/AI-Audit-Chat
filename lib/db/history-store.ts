import type { AuditReport } from '@/lib/audit/report';
import type { SiteReport } from '@/lib/audit/site-report';

/**
 * What the history layer needs from a database, and nothing more.
 *
 * Kept as an interface so the rules that matter (visitor scoping, graceful
 * degradation, ordering) are tested against a small in-memory fake instead of
 * a live Postgres, and so lib/db/history.ts has no idea Prisma exists.
 */

export type AuditKind = 'page' | 'site';

export type SaveAuditInput = {
  visitorId: string;
  kind: AuditKind;
  url: string;
  finalUrl: string | null;
  score: number | null;
  pageCount: number | null;
  report: AuditReport | SiteReport;
};

/** What a history list needs: enough to show a row and link to it. */
export type SavedAuditSummary = {
  id: string;
  kind: AuditKind;
  url: string;
  finalUrl: string | null;
  score: number | null;
  pageCount: number | null;
  createdAt: Date;
};

export type SavedAuditRecord = SavedAuditSummary & { report: unknown };

export type ChatTurnInput = {
  /** The chat UI's message id: the same turn saved twice updates, never duplicates. */
  id: string;
  role: 'user' | 'assistant';
  content: string;
};

export type ChatTurn = ChatTurnInput & { createdAt: Date };

export interface HistoryStore {
  /** Records that this visitor was seen; called before the first write. */
  touchVisitor(visitorId: string): Promise<void>;
  saveAudit(input: SaveAuditInput): Promise<SavedAuditSummary>;
  listAudits(visitorId: string, limit: number): Promise<SavedAuditSummary[]>;
  /** Returns null when the id belongs to someone else: ownership is part of the lookup. */
  getAudit(visitorId: string, id: string): Promise<SavedAuditRecord | null>;
  saveChatTurns(visitorId: string, turns: ChatTurnInput[]): Promise<void>;
  /** Oldest first, so the caller can render a transcript top to bottom. */
  listChatTurns(visitorId: string, limit: number): Promise<ChatTurn[]>;
}
