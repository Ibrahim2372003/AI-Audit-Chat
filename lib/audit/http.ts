import type { SiteFetchErrorCode } from '../security/site-fetch-error';

/**
 * The HTTP bits both audit routes share.
 *
 * app/api/audit (one page) and app/api/site (page discovery) answer with the
 * same envelope and the same status codes, so a caller can treat a bad URL,
 * a blocked address, a site that did not answer and a rate limit the same way
 * whichever route it called.
 */

/**
 * Status codes are part of the contract: the UI tells "your URL is wrong"
 * (400/422) apart from "that site did not answer" (502/504) apart from
 * "slow down" (429).
 */
export const STATUS_BY_CODE: Record<SiteFetchErrorCode, number> = {
  invalid_url: 400,
  blocked_destination: 422,
  not_html: 415,
  http_error: 502,
  dns_failed: 502,
  network_error: 502,
  bad_response: 502,
  too_many_redirects: 502,
  timeout: 504,
};

export function json(body: unknown, status: number, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  });
}

export function siteFetchCodeOf(error: unknown): SiteFetchErrorCode | null {
  // Duck-typed, so detection survives bundling that duplicates the error
  // module (the same reason lib/ai/errors.ts checks the brand property).
  const code = (error as { siteFetchCode?: unknown })?.siteFetchCode;
  return typeof code === 'string' && code in STATUS_BY_CODE ? (code as SiteFetchErrorCode) : null;
}

/** The site-fetch error's own user-safe copy, which never leaks addresses or stacks. */
export function siteFetchMessageOf(error: unknown, fallback: string): string {
  const message = (error as Error)?.message;
  return typeof message === 'string' && message ? message : fallback;
}
