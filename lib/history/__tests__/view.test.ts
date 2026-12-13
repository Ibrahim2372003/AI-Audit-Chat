import { describe, expect, it, vi } from 'vitest';

import { recordChatTurns, recordPageAudit } from '@/lib/db/history';
import { createMemoryStore } from '@/lib/db/__tests__/memory-store';
import { loadHistoryView, loadSavedAuditView } from '../view';
import type { AuditReport } from '@/lib/audit/report';

const PAGE_REPORT = { url: 'https://example.com/', finalUrl: 'https://example.com/', score: 62 } as AuditReport;
const ALICE = 'visitor-alice-0001';
const BOB = 'visitor-bob-0002';

describe('loadHistoryView', () => {
  it('reports history as switched off when there is no database', async () => {
    const view = await loadHistoryView(ALICE, { store: null });

    expect(view).toEqual({ enabled: false, ok: false, audits: [], turns: [] });
  });

  it('returns an empty, working page for a visitor with nothing saved yet', async () => {
    const store = createMemoryStore();

    const view = await loadHistoryView(ALICE, { store });

    expect(view).toEqual({ enabled: true, ok: true, audits: [], turns: [] });
  });

  it('returns a visitor with no cookie an empty page, not an error', async () => {
    const store = createMemoryStore();

    const view = await loadHistoryView(null, { store });

    expect(view.enabled).toBe(true);
    expect(view.ok).toBe(true);
    expect(view.audits).toEqual([]);
  });

  it('loads the audits and the transcript for the visitor only', async () => {
    const store = createMemoryStore();
    await recordPageAudit(ALICE, PAGE_REPORT, { store });
    await recordPageAudit(BOB, PAGE_REPORT, { store });
    await recordChatTurns(ALICE, [{ id: 'm1', role: 'user', content: 'mine' }], { store });
    await recordChatTurns(BOB, [{ id: 'm2', role: 'user', content: 'not mine' }], { store });

    const view = await loadHistoryView(ALICE, { store });

    expect(view.ok).toBe(true);
    expect(view.audits).toHaveLength(1);
    expect(view.turns.map((turn) => turn.content)).toEqual(['mine']);
  });

  it('says the page could not be loaded when the database is unreachable', async () => {
    const store = createMemoryStore();
    store.breakWith();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const view = await loadHistoryView(ALICE, { store });

    expect(view).toEqual({ enabled: true, ok: false, audits: [], turns: [] });
    warn.mockRestore();
  });
});

describe('loadSavedAuditView', () => {
  it('opens the visitor’s own report', async () => {
    const store = createMemoryStore();
    const stamp = await recordPageAudit(ALICE, PAGE_REPORT, { store });

    const view = await loadSavedAuditView(ALICE, stamp.id!, { store });

    expect(view.ok).toBe(true);
    expect(view.audit?.id).toBe(stamp.id);
  });

  it('refuses a report id that belongs to another visitor', async () => {
    const store = createMemoryStore();
    const stamp = await recordPageAudit(BOB, PAGE_REPORT, { store });

    const view = await loadSavedAuditView(ALICE, stamp.id!, { store });

    expect(view.ok).toBe(true);
    expect(view.audit).toBeNull();
  });

  it('reports history as switched off when there is no database', async () => {
    const view = await loadSavedAuditView(ALICE, 'audit-1', { store: null });

    expect(view).toEqual({ enabled: false, ok: false, audit: null });
  });
});
