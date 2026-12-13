import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../route';
import { SiteFetchError } from '@/lib/security/site-fetch-error';
import type { Discovery } from '@/lib/audit/discovery-types';

vi.mock('@/lib/audit/discover', () => ({ discoverSite: vi.fn() }));

const { discoverSite } = await import('@/lib/audit/discover');
const mockedDiscover = vi.mocked(discoverSite);

const DISCOVERY: Discovery = {
  siteUrl: 'https://example.com',
  origin: 'https://example.com',
  source: 'sitemap',
  urls: ['https://example.com/', 'https://example.com/pricing'],
  excluded: [{ url: 'https://example.com/cart', reason: 'blocked-path' }],
  excludedCounts: { 'blocked-path': 1 },
  considered: 3,
  notes: ['Read 2 URLs from https://example.com/sitemap.xml.'],
};

function request(body: unknown, clientKey = `key-${crypto.randomUUID()}`): Request {
  return new Request('http://localhost/api/site', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': clientKey },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  mockedDiscover.mockReset();
});

describe('POST /api/site: discovery', () => {
  it('returns the pages, the source and every exclusion', async () => {
    mockedDiscover.mockResolvedValue(DISCOVERY);

    const response = await POST(request({ url: 'https://example.com' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');

    const body = await response.json();
    expect(body.urls).toEqual(['https://example.com/', 'https://example.com/pricing']);
    expect(body.source).toBe('sitemap');
    expect(body.excluded).toEqual([{ url: 'https://example.com/cart', reason: 'blocked-path' }]);
    expect(mockedDiscover).toHaveBeenCalledWith('https://example.com');
  });

  it('rejects a body that is not JSON', async () => {
    const response = await POST(request('not json'));
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('bad_request');
    expect(mockedDiscover).not.toHaveBeenCalled();
  });

  it('rejects a body with no url', async () => {
    const response = await POST(request({}));
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('bad_request');
  });

  it('maps a bad URL to 400 and a blocked address to 422', async () => {
    mockedDiscover.mockRejectedValueOnce(
      new SiteFetchError('invalid_url', "That doesn't look like a valid public http(s) URL."),
    );
    const invalid = await POST(request({ url: 'nope' }));
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error.code).toBe('invalid_url');

    mockedDiscover.mockRejectedValueOnce(
      new SiteFetchError('blocked_destination', "That address can't be audited."),
    );
    const blocked = await POST(request({ url: 'http://169.254.169.254/' }));
    expect(blocked.status).toBe(422);
    expect((await blocked.json()).error.message).toBe("That address can't be audited.");
  });

  it('maps a timeout to 504 and never leaks a stack', async () => {
    mockedDiscover.mockRejectedValueOnce(
      new SiteFetchError('timeout', "The site didn't respond within 5 seconds.", 'deadline exceeded'),
    );
    const response = await POST(request({ url: 'https://slow.example' }));
    expect(response.status).toBe(504);
    const body = await response.json();
    expect(body.error.message).toBe("The site didn't respond within 5 seconds.");
    expect(JSON.stringify(body)).not.toContain('deadline');
  });

  it('answers 500 for an unexpected failure without naming it', async () => {
    mockedDiscover.mockRejectedValueOnce(new TypeError('Cannot read properties of undefined'));
    const response = await POST(request({ url: 'https://example.com' }));
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error.code).toBe('internal_error');
    expect(JSON.stringify(body)).not.toContain('Cannot read');
  });

  it('uses a valid env override for the discovery limit', async () => {
    mockedDiscover.mockResolvedValue(DISCOVERY);
    process.env.SITE_DISCOVERY_RATE_LIMIT_PER_HOUR = '2';
    const key = `site-env-${crypto.randomUUID()}`;
    expect((await POST(request({ url: 'https://example.com' }, key))).status).toBe(200);
    expect((await POST(request({ url: 'https://example.com' }, key))).status).toBe(200);
    const limited = await POST(request({ url: 'https://example.com' }, key));
    expect(limited.status).toBe(429);
    expect((await limited.json()).error.message).toMatch(/2 per hour/);
    delete process.env.SITE_DISCOVERY_RATE_LIMIT_PER_HOUR;
  });

  it('rate limits discovery after 10 requests with bucket and reset details', async () => {
    mockedDiscover.mockResolvedValue(DISCOVERY);
    const key = `site-${crypto.randomUUID()}`;

    for (let index = 0; index < 10; index += 1) {
      const response = await POST(request({ url: 'https://example.com' }, key));
      expect(response.status).toBe(200);
    }

    const limited = await POST(request({ url: 'https://example.com' }, key));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(limited.headers.get('X-RateLimit-Bucket')).toBe('site-discovery');
    const body = await limited.json();
    expect(body.error.code).toBe('rate_limited');
    expect(body.error.message).toMatch(/site-discovery.*10 per hour.*resets at/);
  });
});
