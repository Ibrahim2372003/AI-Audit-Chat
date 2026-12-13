import { describe, expect, it, vi } from 'vitest';

import {
  getVisitorAudit,
  listVisitorAudits,
  listVisitorChatTurns,
  recordChatTurns,
  recordPageAudit,
  recordSiteAudit,
} from '../history';
import { createMemoryStore } from './memory-store';
import type { AuditReport } from '@/lib/audit/report';
import type { SiteReport } from '@/lib/audit/site-report';

const PAGE_REPORT = {
  url: 'https://example.com/',
  finalUrl: 'https://example.com/',
  score: 62,
} as AuditReport;

const SITE_REPORT = {
  siteUrl: 'https://example.com',
  siteScore: 74,
  audited: 7,
} as SiteReport;

const ALICE = 'visitor-alice-0001';
const BOB = 'visitor-bob-0002';

describe('recording a run', () => {
  it('saves a page report against the visitor and returns the row id', async () => {
    const store = createMemoryStore();

    const stamp = await recordPageAudit(ALICE, PAGE_REPORT, { store });

    expect(stamp).toEqual({ enabled: true, saved: true, id: 'audit-1' });
    expect(store.audits).toHaveLength(1);
    expect(store.audits[0]).toMatchObject({
      visitorId: ALICE,
      kind: 'page',
      url: 'https://example.com/',
      score: 62,
      pageCount: null,
    });
  });

  it('saves a site report with the site score and how many pages answered', async () => {
    const store = createMemoryStore();

    const stamp = await recordSiteAudit(ALICE, SITE_REPORT, { store });

    expect(stamp.saved).toBe(true);
    expect(store.audits[0]).toMatchObject({
      kind: 'site',
      url: 'https://example.com',
      score: 74,
      pageCount: 7,
    });
  });

  it('saves nothing when the request has no visitor', async () => {
    const store = createMemoryStore();

    const stamp = await recordPageAudit(null, PAGE_REPORT, { store });

    expect(stamp).toEqual({ enabled: true, saved: false, id: null });
    expect(store.audits).toHaveLength(0);
  });
});

describe('one visitor can never read another visitor’s rows', () => {
  it('lists only the caller’s audits', async () => {
    const store = createMemoryStore();
    await recordPageAudit(ALICE, PAGE_REPORT, { store });
    await recordPageAudit(ALICE, PAGE_REPORT, { store });
    await recordPageAudit(BOB, PAGE_REPORT, { store });

    const alice = await listVisitorAudits(ALICE, 50, { store });
    const bob = await listVisitorAudits(BOB, 50, { store });

    expect(alice.ok).toBe(true);
    expect(alice.value).toHaveLength(2);
    expect(alice.value.every((audit) => audit.id !== 'audit-3')).toBe(true);
    expect(bob.value.map((audit) => audit.id)).toEqual(['audit-3']);
  });

  it('returns nothing when the id belongs to someone else', async () => {
    const store = createMemoryStore();
    await recordPageAudit(BOB, PAGE_REPORT, { store });

    const own = await getVisitorAudit(BOB, 'audit-1', { store });
    const stolen = await getVisitorAudit(ALICE, 'audit-1', { store });

    expect(own.value?.id).toBe('audit-1');
    expect(stolen.ok).toBe(true);
    expect(stolen.value).toBeNull();
  });

  it('keeps chat transcripts apart too', async () => {
    const store = createMemoryStore();
    await recordChatTurns(ALICE, [{ id: 'm1', role: 'user', content: 'audit example.com' }], { store });
    await recordChatTurns(BOB, [{ id: 'm2', role: 'user', content: 'audit bobs-site.com' }], { store });

    const alice = await listVisitorChatTurns(ALICE, 100, { store });

    expect(alice.value.map((turn) => turn.id)).toEqual(['m1']);
    expect(alice.value.map((turn) => turn.content)).not.toContain('audit bobs-site.com');
  });
});

describe('the history list', () => {
  it('is newest first and honours the limit', async () => {
    const store = createMemoryStore();
    await recordPageAudit(ALICE, PAGE_REPORT, { store });
    await recordPageAudit(ALICE, PAGE_REPORT, { store });
    await recordPageAudit(ALICE, PAGE_REPORT, { store });

    const listed = await listVisitorAudits(ALICE, 2, { store });

    expect(listed.value.map((audit) => audit.id)).toEqual(['audit-3', 'audit-2']);
  });

  it('carries the score and the date the row needs', async () => {
    const store = createMemoryStore();
    await recordPageAudit(ALICE, PAGE_REPORT, { store });

    const [audit] = (await listVisitorAudits(ALICE, 50, { store })).value;

    expect(audit.score).toBe(62);
    expect(audit.createdAt).toBeInstanceOf(Date);
    expect(Number.isNaN(audit.createdAt.getTime())).toBe(false);
  });
});

describe('the chat transcript', () => {
  it('updates a turn instead of duplicating it when the same transcript is saved twice', async () => {
    const store = createMemoryStore();
    const turns = [
      { id: 'm1', role: 'user' as const, content: 'audit example.com' },
      { id: 'm2', role: 'assistant' as const, content: 'The title tag is missing.' },
    ];

    await recordChatTurns(ALICE, turns, { store });
    await recordChatTurns(ALICE, [{ ...turns[1], content: 'The title tag is missing (edited).' }], { store });

    const saved = await listVisitorChatTurns(ALICE, 100, { store });

    expect(saved.value).toHaveLength(2);
    expect(saved.value.map((turn) => turn.content)).toEqual([
      'audit example.com',
      'The title tag is missing (edited).',
    ]);
  });

  it('reads back in the order the conversation happened', async () => {
    const store = createMemoryStore();
    await recordChatTurns(
      ALICE,
      [
        { id: 'm1', role: 'user', content: 'first' },
        { id: 'm2', role: 'assistant', content: 'second' },
        { id: 'm3', role: 'user', content: 'third' },
      ],
      { store },
    );

    const saved = await listVisitorChatTurns(ALICE, 2, { store });

    expect(saved.value.map((turn) => turn.content)).toEqual(['second', 'third']);
  });
});

describe('without a database', () => {
  it('saves nothing and reports history as switched off', async () => {
    const stamp = await recordPageAudit(ALICE, PAGE_REPORT, { store: null });
    const listed = await listVisitorAudits(ALICE, 50, { store: null });

    expect(stamp).toEqual({ enabled: false, saved: false, id: null });
    expect(listed).toEqual({ enabled: false, ok: false, value: [] });
  });

  it('does not throw when the database cannot be reached', async () => {
    const store = createMemoryStore();
    store.breakWith();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const stamp = await recordPageAudit(ALICE, PAGE_REPORT, { store });
    const listed = await listVisitorAudits(ALICE, 50, { store });
    const audit = await getVisitorAudit(ALICE, 'audit-1', { store });

    expect(stamp).toEqual({ enabled: true, saved: false, id: null });
    expect(listed).toEqual({ enabled: true, ok: false, value: [] });
    expect(audit).toEqual({ enabled: true, ok: false, value: null });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('gives up on a database that never answers instead of holding the request', async () => {
    vi.useFakeTimers();
    const store = createMemoryStore();
    store.hang();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const pending = listVisitorAudits(ALICE, 50, { store });
    await vi.advanceTimersByTimeAsync(3000);
    const listed = await pending;

    expect(listed).toEqual({ enabled: true, ok: false, value: [] });
    expect(warn).toHaveBeenCalled();

    warn.mockRestore();
    vi.useRealTimers();
  });
});
