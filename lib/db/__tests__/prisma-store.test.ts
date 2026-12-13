import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { createPrismaStore } from '../prisma-store';

/**
 * These tests assert the exact arguments Prisma is called with.
 *
 * They exist because the isolation rule lives in the WHERE clauses: a future
 * refactor that "cleans up" `findFirst({ where: { id, visitorId } })` into
 * `findUnique({ where: { id } })` would still pass every behavioural test with
 * a fake store, and would hand one visitor another's report in production.
 */

type Call = Record<string, unknown>;

function fakePrisma() {
  const calls: {
    create: Call[];
    findMany: Call[];
    findFirst: Call[];
    upsert: Call[];
    transaction: Call[][];
    visitorUpsert: Call[];
  } = { create: [], findMany: [], findFirst: [], upsert: [], transaction: [], visitorUpsert: [] };

  const prisma = {
    visitor: {
      upsert: async (args: Call) => {
        calls.visitorUpsert.push(args);
        return {};
      },
    },
    savedAudit: {
      create: async (args: Call) => {
        calls.create.push(args);
        const data = args.data as Record<string, unknown>;
        return {
          id: 'audit-1',
          kind: data.kind,
          url: data.url,
          finalUrl: data.finalUrl,
          score: data.score,
          pageCount: data.pageCount,
          createdAt: new Date('2026-12-13T10:00:00.000Z'),
        };
      },
      findMany: async (args: Call) => {
        calls.findMany.push(args);
        return [];
      },
      findFirst: async (args: Call) => {
        calls.findFirst.push(args);
        return null;
      },
    },
    chatMessage: {
      upsert: async (args: Call) => {
        calls.upsert.push(args);
        return {};
      },
      findMany: async (args: Call) => {
        calls.findMany.push(args);
        return [
          { id: 'm2', role: 'assistant', content: 'second', createdAt: new Date('2026-12-13T10:00:02.000Z') },
          { id: 'm1', role: 'user', content: 'first', createdAt: new Date('2026-12-13T10:00:01.000Z') },
        ];
      },
    },
    $transaction: async (statements: Call[]) => {
      calls.transaction.push(statements);
      return [];
    },
  };

  return { prisma: prisma as unknown as PrismaClient, calls };
}

const VISITOR = 'visitor-alice-0001';

describe('saving', () => {
  it('writes the visitor id, the kind, the score and the report', async () => {
    const { prisma, calls } = fakePrisma();
    const store = createPrismaStore(prisma);

    await store.saveAudit({
      visitorId: VISITOR,
      kind: 'page',
      url: 'https://example.com/',
      finalUrl: 'https://example.com/',
      score: 62,
      pageCount: null,
      report: { score: 62 } as never,
    });

    expect(calls.create[0].data).toMatchObject({
      visitorId: VISITOR,
      kind: 'page',
      url: 'https://example.com/',
      score: 62,
      pageCount: null,
    });
  });

  it('upserts a chat turn on the (visitorId, id) pair, so a re-save cannot duplicate it', async () => {
    const { prisma, calls } = fakePrisma();
    const store = createPrismaStore(prisma);

    await store.saveChatTurns(VISITOR, [{ id: 'm1', role: 'user', content: 'hello' }]);

    expect(calls.upsert[0].where).toEqual({ visitorId_id: { visitorId: VISITOR, id: 'm1' } });
    expect(calls.upsert[0].create).toMatchObject({ visitorId: VISITOR, id: 'm1', role: 'user' });
    expect(calls.transaction).toHaveLength(1);
  });

  it('does not open a transaction for an empty transcript', async () => {
    const { prisma, calls } = fakePrisma();
    const store = createPrismaStore(prisma);

    await store.saveChatTurns(VISITOR, []);

    expect(calls.transaction).toHaveLength(0);
  });
});

describe('reading is always scoped to the visitor', () => {
  it('lists with visitorId in the WHERE clause', async () => {
    const { prisma, calls } = fakePrisma();
    const store = createPrismaStore(prisma);

    await store.listAudits(VISITOR, 20);

    expect(calls.findMany[0].where).toEqual({ visitorId: VISITOR });
    expect(calls.findMany[0].take).toBe(20);
    expect(calls.findMany[0].orderBy).toEqual({ createdAt: 'desc' });
  });

  it('looks a report up by id AND visitorId, never by id alone', async () => {
    const { prisma, calls } = fakePrisma();
    const store = createPrismaStore(prisma);

    const result = await store.getAudit(VISITOR, 'audit-1');

    expect(calls.findFirst[0].where).toEqual({ id: 'audit-1', visitorId: VISITOR });
    expect(result).toBeNull();
  });

  it('lists the transcript scoped to the visitor, oldest first', async () => {
    const { prisma, calls } = fakePrisma();
    const store = createPrismaStore(prisma);

    const turns = await store.listChatTurns(VISITOR, 50);

    expect(calls.findMany[0].where).toEqual({ visitorId: VISITOR });
    expect(calls.findMany[0].take).toBe(50);
    expect(turns.map((turn) => turn.content)).toEqual(['first', 'second']);
  });
});

describe('touching the visitor', () => {
  it('creates the row on first sight and only bumps lastSeenAt afterwards', async () => {
    const { prisma, calls } = fakePrisma();
    const store = createPrismaStore(prisma);

    await store.touchVisitor(VISITOR);

    expect(calls.visitorUpsert[0].where).toEqual({ id: VISITOR });
    expect(calls.visitorUpsert[0].create).toEqual({ id: VISITOR });
    expect(calls.visitorUpsert[0].update).toHaveProperty('lastSeenAt');
  });
});
