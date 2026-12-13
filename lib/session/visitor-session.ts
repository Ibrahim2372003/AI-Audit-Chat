import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

/**
 * The anonymous visitor cookie.
 *
 * The value is `v1.<visitorId>.<issuedAtSeconds>.<hmac>`, signed with
 * SESSION_SECRET. It is httpOnly (page JavaScript cannot read it), SameSite=Lax
 * (a third-party form post cannot ride it) and Secure in production.
 *
 * There is no sign-in yet, so this cookie is the whole of a visitor's identity:
 * every history row is keyed by the id inside it, and a value that fails the
 * signature is treated as no cookie at all. That is why the signature is
 * compared in constant time and why the visitor id is never taken from a
 * request body.
 */

export const VISITOR_COOKIE = 'aac_visitor';

const VERSION = 'v1';
const MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
/** Tolerance for a clock that is a little ahead of ours. */
const MAX_CLOCK_SKEW_SECONDS = 60;
const MIN_SECRET_LENGTH = 16;
const VISITOR_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export type VisitorSession = {
  visitorId: string;
  /** Set only when this request arrived without a usable cookie. */
  setCookie: string | null;
};

/** The signing secret, or null when history cannot be switched on. */
export function sessionSecret(): string | null {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < MIN_SECRET_LENGTH) return null;
  return secret;
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

function signaturesMatch(expected: string, received: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(received, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function createSessionValue(visitorId: string, secret: string, now = Date.now()): string {
  const issuedAt = Math.floor(now / 1000);
  const payload = `${VERSION}.${visitorId}.${issuedAt}`;
  return `${payload}.${sign(payload, secret)}`;
}

/** The visitor id inside a cookie value, or null if the value is not ours. */
export function readSessionValue(
  value: string | null | undefined,
  secret: string,
  now = Date.now(),
): { visitorId: string } | null {
  if (!value) return null;

  const parts = value.split('.');
  if (parts.length !== 4) return null;

  const [version, visitorId, issuedAtRaw, signature] = parts;
  if (version !== VERSION) return null;
  if (!VISITOR_ID_PATTERN.test(visitorId)) return null;

  const issuedAt = Number(issuedAtRaw);
  if (!Number.isSafeInteger(issuedAt)) return null;

  const nowSeconds = Math.floor(now / 1000);
  if (issuedAt > nowSeconds + MAX_CLOCK_SKEW_SECONDS) return null;
  if (nowSeconds - issuedAt > MAX_AGE_SECONDS) return null;

  const expected = sign(`${version}.${visitorId}.${issuedAtRaw}`, secret);
  if (!signaturesMatch(expected, signature)) return null;

  return { visitorId };
}

export function buildSetCookie(value: string, secure: boolean): string {
  const attributes = [
    `${VISITOR_COOKIE}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${MAX_AGE_SECONDS}`,
  ];
  if (secure) attributes.push('Secure');
  return attributes.join('; ');
}

/** Reads one cookie out of a raw `Cookie:` header. */
export function readCookieHeader(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const pair of header.split(';')) {
    const index = pair.indexOf('=');
    if (index === -1) continue;
    if (pair.slice(0, index).trim() !== name) continue;
    return pair.slice(index + 1).trim();
  }
  return null;
}

/** The visitor this request already has, or null. Never mints one. */
export function readSession(req: Request): VisitorSession | null {
  const secret = sessionSecret();
  if (!secret) return null;

  const value = readCookieHeader(req.headers.get('cookie'), VISITOR_COOKIE);
  const parsed = readSessionValue(value, secret);
  return parsed ? { visitorId: parsed.visitorId, setCookie: null } : null;
}

/**
 * The visitor this request has, minting one when the cookie is missing or does
 * not verify. Returns null only when history is switched off (no secret), so
 * callers can pass `session?.visitorId ?? null` without branching.
 */
export function ensureSession(req: Request): VisitorSession | null {
  const existing = readSession(req);
  if (existing) return existing;

  const secret = sessionSecret();
  if (!secret) return null;

  const visitorId = randomUUID();
  return {
    visitorId,
    setCookie: buildSetCookie(createSessionValue(visitorId, secret), process.env.NODE_ENV === 'production'),
  };
}

/** Attaches the Set-Cookie header when this request minted a session. */
export function withSessionCookie<T extends Response>(response: T, session: VisitorSession | null): T {
  if (session?.setCookie) response.headers.append('Set-Cookie', session.setCookie);
  return response;
}

/** For server components: the visitor id behind a cookie value, or null. */
export function sessionFromCookieValue(value: string | null | undefined): string | null {
  const secret = sessionSecret();
  if (!secret) return null;
  return readSessionValue(value, secret)?.visitorId ?? null;
}
