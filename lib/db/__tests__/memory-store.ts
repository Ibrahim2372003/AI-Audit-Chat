import type {
  ChatTurn,
  ChatTurnInput,
  HistoryStore,
  SavedAuditRecord,
  SavedAuditSummary,
  SaveAuditInput,
} from '../history-store';

/**
 * An in-memory HistoryStore for tests.
 *
 * It implements the same contract as the Prisma store, including the part that
 * matters most: a row is only returned when BOTH the id and the visitor id
 * match. That is what makes the isolation tests meaningful without Postgres.
 */
export type MemoryStore = HistoryStore & {
  audits: Array<SavedAuditSummary & { visitorId: string; report: unknown }>;
  turns: Array<ChatTurn & { visitorId: string; seq: number }>;
  /** Makes every call behave like a database that cannot be reached. */
  breakWith(error?: Error): void;
  recover(): void;
  /** Makes every call hang, to exercise the caller's time budget. */
  hang(): void;
};

function summaryOf(row: SavedAuditSummary): SavedAuditSummary {
  return {
    id: row.id,
    kind: row.kind,
    url: row.url,
    finalUrl: row.finalUrl,
    score: row.score,
    pageCount: row.pageCount,
    createdAt: row.createdAt,
  };
}

export function createMemoryStore(): MemoryStore {
  const audits: MemoryStore['audits'] = [];
  const turns: MemoryStore['turns'] = [];
  let failure: Error | null = null;
  let hanging = false;
  let clock = Date.UTC(2026, 11, 13, 10, 0, 0);

  const tick = () => {
    clock += 1000;
    return new Date(clock);
  };

  const check = async () => {
    if (failure) throw failure;
    if (hanging) await new Promise<never>(() => {});
  };

  const store: MemoryStore = {
    audits,
    turns,

    breakWith(error?: Error) {
      failure =
        error ??
        Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), {
          name: 'PrismaClientInitializationError',
        });
    },

    recover() {
      failure = null;
      hanging = false;
    },

    hang() {
      hanging = true;
    },

    async touchVisitor(visitorId: string) {
      await check();
      void visitorId;
    },

    async saveAudit(input: SaveAuditInput) {
      await check();
      const row = {
        id: `audit-${audits.length + 1}`,
        visitorId: input.visitorId,
        kind: input.kind,
        url: input.url,
        finalUrl: input.finalUrl,
        score: input.score,
        pageCount: input.pageCount,
        createdAt: tick(),
        report: input.report,
      };
      audits.push(row);
      return summaryOf(row);
    },

    async listAudits(visitorId: string, limit: number) {
      await check();
      return audits
        .filter((row) => row.visitorId === visitorId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, limit)
        .map(summaryOf);
    },

    async getAudit(visitorId: string, id: string): Promise<SavedAuditRecord | null> {
      await check();
      const row = audits.find((candidate) => candidate.id === id && candidate.visitorId === visitorId);
      return row ? { ...summaryOf(row), report: row.report } : null;
    },

    async saveChatTurns(visitorId: string, incoming: ChatTurnInput[]) {
      await check();
      for (const turn of incoming) {
        const existing = turns.find((row) => row.visitorId === visitorId && row.id === turn.id);
        if (existing) {
          existing.content = turn.content;
          continue;
        }
        turns.push({ ...turn, visitorId, seq: turns.length + 1, createdAt: tick() });
      }
    },

    async listChatTurns(visitorId: string, limit: number) {
      await check();
      return turns
        .filter((row) => row.visitorId === visitorId)
        .sort((a, b) => a.seq - b.seq)
        .slice(-limit);
    },
  };

  return store;
}
