import { beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as postAudit } from '../route';
import { POST as postSiteAudit } from '../../site-audit/route';
import type { AuditRun } from '@/lib/audit/run-audit';

/**
 * With no database configured, /api/audit must answer exactly as it did before
 * persistence existed: the same report, plus a `history` stamp saying so, and
 * no session cookie set.
 */

vi.mock('@/lib/audit/run-audit', () => ({ runAudit: vi.fn() }));

const { runAudit } = await import('@/lib/audit/run-audit');
const mockedRunAudit = vi.mocked(runAudit);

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

function request(path: string): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `key-${crypto.randomUUID()}` },
    body: JSON.stringify({ url: 'https://example.com/' }),
  });
}

beforeEach(() => {
  mockedRunAudit.mockReset();
  mockedRunAudit.mockResolvedValue(RUN);
  delete process.env.DATABASE_URL;
  delete process.env.SESSION_SECRET;
});

describe('/api/audit with history switched off', () => {
  it('returns the whole report and says history is not enabled', async () => {
    const response = await postAudit(request('/api/audit'));

    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();

    const body = await response.json();
    expect(body.score).toBe(20);
    expect(body.finalUrl).toBe('https://example.com/');
    expect(body.actions.length).toBeGreaterThan(0);
    expect(body.history).toEqual({ enabled: false, saved: false, id: null });
  });

  it('leaves the site-page audits untouched, since a site run is saved whole elsewhere', async () => {
    const response = await postSiteAudit(request('/api/site-audit'));

    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();

    const body = await response.json();
    expect(body.score).toBe(20);
    expect(body).not.toHaveProperty('history');
  });
});
