import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  VISITOR_COOKIE,
  buildSetCookie,
  createSessionValue,
  ensureSession,
  readCookieHeader,
  readSession,
  readSessionValue,
  sessionFromCookieValue,
  withSessionCookie,
} from '../visitor-session';

const SECRET = 'test-secret-0123456789abcdef';
const NOW = Date.UTC(2026, 11, 13, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const VISITOR = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

function requestWith(cookie?: string): Request {
  return new Request('http://localhost/api/audit', {
    method: 'POST',
    headers: cookie ? { cookie } : {},
  });
}

let previousSecret: string | undefined;

beforeEach(() => {
  previousSecret = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = SECRET;
});

afterEach(() => {
  if (previousSecret === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = previousSecret;
});

describe('signing and verifying', () => {
  it('round-trips the visitor id', () => {
    const value = createSessionValue(VISITOR, SECRET, NOW);

    expect(readSessionValue(value, SECRET, NOW)).toEqual({ visitorId: VISITOR });
  });

  it('rejects a swapped visitor id, even with the original signature', () => {
    const value = createSessionValue(VISITOR, SECRET, NOW);
    const parts = value.split('.');
    parts[1] = 'ffffffff-0000-4000-8000-000000000000';

    expect(readSessionValue(parts.join('.'), SECRET, NOW)).toBeNull();
  });

  it('rejects a tampered signature', () => {
    const value = createSessionValue(VISITOR, SECRET, NOW);
    const tampered = `${value.slice(0, -2)}xy`;

    expect(readSessionValue(tampered, SECRET, NOW)).toBeNull();
  });

  it('rejects a value signed with another secret', () => {
    const value = createSessionValue(VISITOR, 'a-different-secret-value', NOW);

    expect(readSessionValue(value, SECRET, NOW)).toBeNull();
  });

  it('rejects a value older than a year', () => {
    const value = createSessionValue(VISITOR, SECRET, NOW - 366 * DAY);

    expect(readSessionValue(value, SECRET, NOW)).toBeNull();
  });

  it('rejects a value issued in the future beyond a minute of clock skew', () => {
    const value = createSessionValue(VISITOR, SECRET, NOW + 5 * 60 * 1000);

    expect(readSessionValue(value, SECRET, NOW)).toBeNull();
  });

  it('rejects junk without throwing', () => {
    for (const value of ['', 'nope', 'v1.only-three', 'v2.' + VISITOR + '.1.abc', 'v1..1.abc']) {
      expect(readSessionValue(value, SECRET, NOW)).toBeNull();
    }
    expect(readSessionValue(undefined, SECRET, NOW)).toBeNull();
    expect(readSessionValue(null, SECRET, NOW)).toBeNull();
  });
});

describe('the cookie', () => {
  it('is httpOnly, SameSite=Lax, path-wide, and long lived', () => {
    const cookie = buildSetCookie('v1.x.1.sig', false);

    expect(cookie).toContain(`${VISITOR_COOKIE}=`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('Max-Age=');
    expect(cookie).not.toContain('Secure');
  });

  it('adds Secure when asked', () => {
    expect(buildSetCookie('v1.x.1.sig', true)).toContain('Secure');
  });

  it('is only sent when this request minted a session', () => {
    const minted = new Response('ok');
    withSessionCookie(minted, { visitorId: VISITOR, setCookie: buildSetCookie('v', false) });
    expect(minted.headers.get('set-cookie')).toContain(VISITOR_COOKIE);

    const reused = new Response('ok');
    withSessionCookie(reused, { visitorId: VISITOR, setCookie: null });
    expect(reused.headers.get('set-cookie')).toBeNull();

    const anonymous = new Response('ok');
    withSessionCookie(anonymous, null);
    expect(anonymous.headers.get('set-cookie')).toBeNull();
  });

  it('reads one cookie out of a header that carries several', () => {
    expect(readCookieHeader(`a=1; ${VISITOR_COOKIE}=v1.abc; b=2`, VISITOR_COOKIE)).toBe('v1.abc');
    expect(readCookieHeader('a=1', VISITOR_COOKIE)).toBeNull();
    expect(readCookieHeader(null, VISITOR_COOKIE)).toBeNull();
  });
});

describe('on a request', () => {
  it('mints a session when there is no cookie', () => {
    const session = ensureSession(requestWith());

    expect(session).not.toBeNull();
    expect(session?.setCookie).toContain('HttpOnly');
    expect(session?.visitorId).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it('reuses a valid cookie without setting a new one', () => {
    const value = createSessionValue(VISITOR, SECRET);
    const session = ensureSession(requestWith(`${VISITOR_COOKIE}=${value}`));

    expect(session).toEqual({ visitorId: VISITOR, setCookie: null });
  });

  it('replaces a cookie that does not verify instead of trusting it', () => {
    const session = ensureSession(requestWith(`${VISITOR_COOKIE}=v1.${VISITOR}.9999999999.bad`));

    expect(session?.visitorId).not.toBe(VISITOR);
    expect(session?.setCookie).toContain('HttpOnly');
  });

  it('reads the visitor without minting anything', () => {
    const value = createSessionValue(VISITOR, SECRET);

    expect(readSession(requestWith(`${VISITOR_COOKIE}=${value}`))).toEqual({
      visitorId: VISITOR,
      setCookie: null,
    });
    expect(readSession(requestWith())).toBeNull();
  });

  it('does nothing at all when no secret is configured', () => {
    delete process.env.SESSION_SECRET;

    expect(ensureSession(requestWith())).toBeNull();
    expect(readSession(requestWith())).toBeNull();
    expect(sessionFromCookieValue(createSessionValue(VISITOR, SECRET))).toBeNull();
  });

  it('refuses a secret that is too short to be worth signing with', () => {
    process.env.SESSION_SECRET = 'short';

    expect(ensureSession(requestWith())).toBeNull();
  });
});

describe('server components', () => {
  it('resolves a visitor id from a cookie value', () => {
    expect(sessionFromCookieValue(createSessionValue(VISITOR, SECRET))).toBe(VISITOR);
    expect(sessionFromCookieValue('v1.nope')).toBeNull();
    expect(sessionFromCookieValue(undefined)).toBeNull();
  });
});
