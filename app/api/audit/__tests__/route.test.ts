import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleAudit, POST } from '../route';
import { POST as postSiteAudit } from '../../site-audit/route';
import { SiteFetchError } from '@/lib/security/site-fetch-error';
import type { AuditRun } from '@/lib/audit/run-audit';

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
  findings: [
    { label: 'Title tag present', pass: true, value: 'Example Domain' },
    { label: 'Meta description present', pass: false, value: null },
  ],
};

function request(body: unknown, clientKey = `key-${crypto.randomUUID()}`): Request {
  return new Request('http://localhost/api/audit', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': clientKey },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  mockedRunAudit.mockReset();
});

describe('POST /api/audit: the report', () => {
  it('returns the run plus the prioritised action list, with no model involved', async () => {
    mockedRunAudit.mockResolvedValue(RUN);

    const response = await POST(request({ url: 'https://example.com/' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');

    const body = await response.json();
    expect(body.score).toBe(20);
    expect(body.finalUrl).toBe('https://example.com/');
    expect(Array.isArray(body.findings)).toBe(true);
    expect(Array.isArray(body.actions)).toBe(true);
    expect(body.actions.length).toBeGreaterThan(0);
    expect(body.summary.total).toBe(body.actions.length);
    expect(Array.isArray(body.notes)).toBe(true);
    // ordered: the most important action first
    expect(body.actions[0].severity).toBe('high');
    expect(body.actions[0].id).toBe('missing-description');
  });

  it('trims the URL before auditing it', async () => {
    mockedRunAudit.mockResolvedValue(RUN);
    await POST(request({ url: '  https://example.com/  ' }));
    expect(mockedRunAudit).toHaveBeenCalledWith('https://example.com/');
  });

  it('reports a redirect in the notes rather than silently auditing another URL', async () => {
    mockedRunAudit.mockResolvedValue({ ...RUN, finalUrl: 'https://www.example.com/' });
    const body = await (await POST(request({ url: 'https://example.com/' }))).json();
    expect(body.notes.join(' ')).toContain('https://www.example.com/');
  });
});

describe('POST /api/audit: typed failures', () => {
  it('rejects a URL that is not a public http(s) URL without fetching it', async () => {
    const actual = await vi.importActual<typeof import('@/lib/audit/run-audit')>(
      '@/lib/audit/run-audit',
    );
    mockedRunAudit.mockImplementation(actual.runAudit);

    const response = await POST(request({ url: 'file:///etc/passwd' }));
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('invalid_url');
  });

  it('refuses internal destinations with 422', async () => {
    const actual = await vi.importActual<typeof import('@/lib/audit/run-audit')>(
      '@/lib/audit/run-audit',
    );
    mockedRunAudit.mockImplementation(actual.runAudit);

    for (const url of ['http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data/']) {
      const response = await POST(request({ url }));
      expect(response.status).toBe(422);
      expect((await response.json()).error.code).toBe('blocked_destination');
    }
  });

  it('maps a slow site to 504 and a failed fetch to 502', async () => {
    mockedRunAudit.mockRejectedValue(
      new SiteFetchError('timeout', 'The site did not respond within 8 seconds.', 'deadline'),
    );
    const timeout = await POST(request({ url: 'https://slow.example/' }));
    expect(timeout.status).toBe(504);
    const timeoutBody = await timeout.json();
    expect(timeoutBody.error.code).toBe('timeout');
    expect(timeoutBody.error.message).toMatch(/8 seconds/);

    mockedRunAudit.mockRejectedValue(
      new SiteFetchError('http_error', 'Fetch failed: 403 Forbidden', 'status 403'),
    );
    const failed = await POST(request({ url: 'https://blocked.example/' }));
    expect(failed.status).toBe(502);
    expect((await failed.json()).error.code).toBe('http_error');
  });

  it('never forwards the diagnostic detail of a site failure', async () => {
    mockedRunAudit.mockRejectedValue(
      new SiteFetchError('dns_failed', "Couldn't resolve that hostname.", 'ENOTFOUND internal.corp'),
    );
    const response = await POST(request({ url: 'https://nope.example/' }));
    const body = await response.json();
    expect(JSON.stringify(body)).not.toContain('ENOTFOUND');
    expect(JSON.stringify(body)).not.toContain('internal.corp');
  });

  it('answers 500 for an unexpected error without echoing it', async () => {
    mockedRunAudit.mockRejectedValue(new Error('kaboom: /secret/path'));
    const response = await POST(request({ url: 'https://example.com/' }));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error.code).toBe('internal_error');
    expect(JSON.stringify(body)).not.toContain('kaboom');
  });

  it('rejects a body with no url, and a body that is not JSON', async () => {
    const missing = await POST(request({}));
    expect(missing.status).toBe(400);
    expect((await missing.json()).error.code).toBe('bad_request');

    const notJson = await POST(request('not json'));
    expect(notJson.status).toBe(400);
    expect((await notJson.json()).error.code).toBe('bad_request');

    expect(mockedRunAudit).not.toHaveBeenCalled();
  });
});

describe('POST /api/audit: limits', () => {
  it('rate limits repeated audits from one client and says when to retry', async () => {
    mockedRunAudit.mockResolvedValue(RUN);
    const clientKey = `limited-${crypto.randomUUID()}`;

    for (let i = 0; i < 30; i += 1) {
      const response = await POST(request({ url: 'https://example.com/' }, clientKey));
      expect(response.status).toBe(200);
    }

    const limited = await POST(request({ url: 'https://example.com/' }, clientKey));
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toMatch(/^\d+$/);
    expect((await limited.json()).error.code).toBe('rate_limited');
  });

  it('gives site-page audits a separate 100/hour bucket and preserves the 30/hour single-page limit', async () => {
    mockedRunAudit.mockResolvedValue(RUN);
    const key = `buckets-${crypto.randomUUID()}`;
    for (let index = 0; index < 30; index += 1) {
      expect((await POST(request({ url: 'https://example.com/' }, key))).status).toBe(200);
    }
    const singleLimited = await POST(request({ url: 'https://example.com/' }, key));
    expect(singleLimited.status).toBe(429);
    expect(singleLimited.headers.get('X-RateLimit-Bucket')).toBe('single-page-audits');
    expect((await singleLimited.json()).error.message).toMatch(/single-page-audits.*30 per hour.*resets at/);
    const siteRequest = () => new Request('http://localhost/api/site-audit', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': key }, body: JSON.stringify({ url: 'https://example.com/' }) });
    for (let index = 0; index < 100; index += 1) {
      expect((await postSiteAudit(siteRequest())).status).toBe(200);
    }
    const siteLimited = await postSiteAudit(siteRequest());
    expect(siteLimited.status).toBe(429);
    expect(siteLimited.headers.get('X-RateLimit-Bucket')).toBe('site-page-audits');
    expect((await siteLimited.json()).error.message).toMatch(/site-page-audits.*100 per hour.*resets at/);
  });

  it('uses per-endpoint environment overrides and falls back to safe defaults', async () => {
    mockedRunAudit.mockResolvedValue(RUN);
    const key = `audit-env-${crypto.randomUUID()}`;
    process.env.AUDIT_PAGE_RATE_LIMIT_PER_HOUR = '2';
    expect((await POST(request({ url: 'https://example.com/' }, key))).status).toBe(200);
    expect((await POST(request({ url: 'https://example.com/' }, key))).status).toBe(200);
    const limited = await POST(request({ url: 'https://example.com/' }, key));
    expect(limited.status).toBe(429);
    expect((await limited.json()).error.message).toMatch(/2 per hour/);
    delete process.env.AUDIT_PAGE_RATE_LIMIT_PER_HOUR;
  });

  it('keeps its own bucket, so a report does not spend the chat budget', async () => {
    mockedRunAudit.mockResolvedValue(RUN);
    const clientKey = `shared-${crypto.randomUUID()}`;
    const { rateLimit } = await import('@/lib/security/rate-limit');

    await POST(request({ url: 'https://example.com/' }, clientKey));

    const chatLimit = rateLimit(clientKey);
    expect(chatLimit.ok).toBe(true);
    expect(chatLimit.retryAfterSeconds).toBe(0);
  });
});
