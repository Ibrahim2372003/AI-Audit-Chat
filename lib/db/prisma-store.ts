import type { Prisma, PrismaClient } from '@prisma/client';

import type {
  ChatTurn,
  ChatTurnInput,
  HistoryStore,
  SavedAuditRecord,
  SavedAuditSummary,
  SaveAuditInput,
} from './history-store';

/**
 * The only module that talks to Postgres.
 *
 * Two rules hold throughout:
 *
 * 1. Every statement that reads a row carries `visitorId` in its WHERE clause.
 *    There is no "fetch by id, then check the owner": an id on its own never
 *    resolves a row, so a leaked or guessed id cannot reach another visitor's
 *    history. lib/db/__tests__/prisma-store.test.ts asserts the exact
 *    arguments of each call, because this is the kind of guarantee that decays
 *    silently otherwise.
 * 2. Nothing here decides whether history is on. The caller does (see
 *    lib/db/history.ts), and a database that is down is that caller's problem
 *    too: this module throws, the caller absorbs.
 */

const SUMMARY_SELECT = {
  id: true,
  kind: true,
  url: true,
  finalUrl: true,
  score: true,
  pageCount: true,
  createdAt: true,
} as const;

type SummaryRow = {
  id: string;
  kind: string;
  url: string;
  finalUrl: string | null;
  score: number | null;
  pageCount: number | null;
  createdAt: Date;
};

function toSummary(row: SummaryRow): SavedAuditSummary {
  return {
    id: row.id,
    kind: row.kind === 'site' ? 'site' : 'page',
    url: row.url,
    finalUrl: row.finalUrl,
    score: row.score,
    pageCount: row.pageCount,
    createdAt: row.createdAt,
  };
}

function toTurn(row: { id: string; role: string; content: string; createdAt: Date }): ChatTurn {
  return {
    id: row.id,
    role: row.role === 'assistant' ? 'assistant' : 'user',
    content: row.content,
    createdAt: row.createdAt,
  };
}

export function createPrismaStore(prisma: PrismaClient): HistoryStore {
  return {
    async touchVisitor(visitorId: string) {
      await prisma.visitor.upsert({
        where: { id: visitorId },
        create: { id: visitorId },
        update: { lastSeenAt: new Date() },
      });
    },

    async saveAudit(input: SaveAuditInput) {
      const row = await prisma.savedAudit.create({
        data: {
          visitorId: input.visitorId,
          kind: input.kind,
          url: input.url,
          finalUrl: input.finalUrl,
          score: input.score,
          pageCount: input.pageCount,
          report: input.report as unknown as Prisma.InputJsonValue,
        },
        select: SUMMARY_SELECT,
      });
      return toSummary(row);
    },

    async listAudits(visitorId: string, limit: number) {
      const rows = await prisma.savedAudit.findMany({
        where: { visitorId },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: SUMMARY_SELECT,
      });
      return rows.map(toSummary);
    },

    async getAudit(visitorId: string, id: string): Promise<SavedAuditRecord | null> {
      const row = await prisma.savedAudit.findFirst({
        where: { id, visitorId },
        select: { ...SUMMARY_SELECT, report: true },
      });
      if (!row) return null;
      return { ...toSummary(row), report: row.report };
    },

    async saveChatTurns(visitorId: string, turns: ChatTurnInput[]) {
      if (turns.length === 0) return;
      await prisma.$transaction(
        turns.map((turn) =>
          prisma.chatMessage.upsert({
            where: { visitorId_id: { visitorId, id: turn.id } },
            create: { id: turn.id, visitorId, role: turn.role, content: turn.content },
            update: { content: turn.content },
          }),
        ),
      );
    },

    async listChatTurns(visitorId: string, limit: number) {
      const rows = await prisma.chatMessage.findMany({
        where: { visitorId },
        orderBy: { seq: 'desc' },
        take: limit,
        select: { id: true, role: true, content: true, createdAt: true },
      });
      // Read newest-first so `take` keeps the latest turns, then flip back to
      // the order a transcript is read in.
      return rows.reverse().map(toTurn);
    },
  };
}
