import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AuditRun } from '@/lib/audit/run-audit';

/**
 * A database that is configured but unreachable must not change the audit.
 *
 * The history layer is stubbed to behave exactly as it does when Postgres is
 * down (lib/db/history.ts catches the driver error and answers saved: false);
 * lib/db/__tests__/history.test.ts covers that catch against a throwing store,
 * and this test covers the route's side of the contract: full report, 200,
 * session cookie still issued so the visitor keeps their identity.
 */

vi.mock('@/lib/audit/run-audit', () => ({ runAudit: vi.fn() }));
vi.mock('@/lib/db/history', () => ({
  recordPageAudit: vi.fn(async () => ({ enabled: true, saved: false, id: null })),
  recordSiteAudit: vi.fn(async () => ({ enabled: true, saved: false, id: null })),
  recordChatTurns: vi.fn(async () => ({ enabled: true, saved: false, id: null })),
  historyEnabled: vi.fn(() => true),
}));

const { runAudit } = await import('@/lib/audit/run-audit');
const mockedRunAudit = vi.mocked(runAudit);
const { POST: postAudit } = await import('../route');

const RUN: AuditRun = {
  url: 'https://example.com/',
  finalUrl: 'https://example.com/',
  fetchedAt: '2026-12-13T00:00:00.000Z',
  truncated: false,
  score: 20,
  tags: {
    title: 'Example Domain',
    description: null,
    canonical: null,
    robots: null,
    ogTitle: null,
    ogImage: null,
    twitterCard: null,
  },
  findings: [{ label: 'Title tag present', pass: true, value: 'Example Domain' }],
};

beforeEach(() => {
  mockedRunAudit.mockReset();
  mockedRunAudit.mockResolvedValue(RUN);
  process.env.SESSION_SECRET = 'test-secret-0123456789abcdef';
  process.env.DATABASE_URL = 'postgresql://user:pass@127.0.0.1:1/db';
});

afterEach(() => {
  delete process.env.SESSION_SECRET;
  delete process.env.DATABASE_URL;
});

describe('/api/audit with a database that does not answer', () => {
  it('still returns the full report, and says the run was not saved', async () => {
    const response = await postAudit(
      new Request('http://localhost/api/audit', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': `key-${crypto.randomUUID()}` },
        body: JSON.stringify({ url: 'https://example.com/' }),
      }),
    );

    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body.score).toBe(20);
    expect(body.actions.length).toBeGreaterThan(0);
    expect(body.summary.total).toBe(body.actions.length);
    expect(body.history).toEqual({ enabled: true, saved: false, id: null });
    // The visitor keeps an identity even when nothing could be saved.
    expect(response.headers.get('set-cookie')).toContain('aac_visitor=');
  });
});
