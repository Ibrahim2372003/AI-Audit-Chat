import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '../audits/route';

vi.mock('@/lib/db/history', () => ({
  recordSiteAudit: vi.fn(async () => ({ enabled: true, saved: true, id: 'audit-9' })),
  recordPageAudit: vi.fn(),
  recordChatTurns: vi.fn(),
  historyEnabled: vi.fn(() => true),
}));

const { recordSiteAudit } = await import('@/lib/db/history');
const mockedRecordSiteAudit = vi.mocked(recordSiteAudit);

const REPORT = {
  siteUrl: 'https://example.com',
  siteScore: 74,
  audited: 7,
  pages: [],
  issues: [],
};

function post(body: unknown): Request {
  return new Request('http://localhost/api/history/audits', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `key-${crypto.randomUUID()}` },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  mockedRecordSiteAudit.mockClear();
  process.env.SESSION_SECRET = 'test-secret-0123456789abcdef';
});

afterEach(() => {
  delete process.env.SESSION_SECRET;
});

describe('POST /api/history/audits', () => {
  it('saves a site report for the visitor behind the cookie', async () => {
    const response = await POST(post({ kind: 'site', report: REPORT }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ history: { enabled: true, saved: true, id: 'audit-9' } });
    expect(response.headers.get('set-cookie')).toContain('aac_visitor=');
    expect(mockedRecordSiteAudit).toHaveBeenCalledWith(
      expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/),
      expect.objectContaining({ siteUrl: 'https://example.com', siteScore: 74 }),
    );
  });

  it('ignores a visitor id supplied in the body', async () => {
    await POST(post({ kind: 'site', report: REPORT, visitorId: 'someone-else' }));

    expect(mockedRecordSiteAudit.mock.calls[0][0]).not.toBe('someone-else');
  });

  it('rejects a report that is not a site report', async () => {
    const response = await POST(post({ kind: 'site', report: { siteUrl: 'https://example.com' } }));

    expect(response.status).toBe(400);
    expect(mockedRecordSiteAudit).not.toHaveBeenCalled();
  });

  it('rejects a body that is not JSON', async () => {
    const response = await POST(post('not json'));

    expect(response.status).toBe(400);
  });

  it('refuses a report large enough to be abuse', async () => {
    const response = await POST(
      post({ kind: 'site', report: { ...REPORT, pages: new Array(20000).fill({ url: 'https://example.com' }) } }),
    );

    expect(response.status).toBe(413);
    expect(mockedRecordSiteAudit).not.toHaveBeenCalled();
  });

  it('still answers 200 when history is switched off', async () => {
    mockedRecordSiteAudit.mockResolvedValueOnce({ enabled: false, saved: false, id: null });
    delete process.env.SESSION_SECRET;

    const response = await POST(post({ kind: 'site', report: REPORT }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ history: { enabled: false, saved: false, id: null } });
    expect(response.headers.get('set-cookie')).toBeNull();
  });
});
