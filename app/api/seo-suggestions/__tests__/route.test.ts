import { describe, expect, it } from 'vitest';
import { POST } from '../route';

function request(body: string, clientKey: string): Request {
  return new Request('http://localhost/api/seo-suggestions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': clientKey,
    },
    body,
  });
}

describe('POST /api/seo-suggestions', () => {
  it('rejects invalid and credential-bearing URLs before auditing', async () => {
    for (const url of ['file:///etc/passwd', 'https://user:pass@example.com']) {
      const response = await POST(
        request(JSON.stringify({ url }), `invalid-url-${crypto.randomUUID()}`),
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: 'Provide a valid HTTP or HTTPS URL without embedded credentials.',
      });
    }
  });

  it('rejects request bodies larger than the endpoint limit', async () => {
    const response = await POST(
      request(
        JSON.stringify({ url: `https://example.com/${'x'.repeat(4100)}` }),
        `oversized-${crypto.randomUUID()}`,
      ),
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: 'Request body is too large.' });
  });

  it('rate limits repeated calls and includes Retry-After', async () => {
    const clientKey = `rate-limit-${crypto.randomUUID()}`;

    for (let i = 0; i < 20; i += 1) {
      const response = await POST(request(JSON.stringify({ url: 'file:///invalid' }), clientKey));
      expect(response.status).toBe(400);
    }

    const limited = await POST(
      request(JSON.stringify({ url: 'file:///invalid' }), clientKey),
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toMatch(/^\d+$/);
    expect(await limited.json()).toEqual({
      error: 'Rate limit exceeded. Try again shortly.',
    });
  });
});
