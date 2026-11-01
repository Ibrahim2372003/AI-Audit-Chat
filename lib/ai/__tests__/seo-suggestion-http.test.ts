import { describe, expect, it } from 'vitest';
import { SiteFetchError } from '../../security/site-fetch-error';
import {
  INSUFFICIENT_DATA_MESSAGE,
  INVALID_OUTPUT_MESSAGE,
  UNSAFE_OUTPUT_MESSAGE,
  suggestionErrorResponse,
} from '../seo-suggestion-http';
import {
  InsufficientPageDataError,
  InvalidSeoSuggestionOutputError,
  SeoSuggestionConfigurationError,
  UnsafeSeoSuggestionOutputError,
} from '../seo-suggestions';

function respond(error: unknown) {
  const logged: unknown[][] = [];
  const logger = {
    warn: (...args: unknown[]) => void logged.push(args),
    error: (...args: unknown[]) => void logged.push(args),
  };
  const response = suggestionErrorResponse(error, 'https://example.com/p?token=SECRET', logger);
  return { response, logged };
}
const read = async (error: unknown) => {
  const { response, logged } = respond(error);
  return { status: response.status, body: await response.json(), logged };
};

describe('suggestionErrorResponse', () => {
  it('REGRESSION: a page with no title or description is refused with a clear 422', async () => {
    const { status, body } = await read(new InsufficientPageDataError());
    expect(status).toBe(422);
    expect(body).toEqual({ error: INSUFFICIENT_DATA_MESSAGE });
    expect(INSUFFICIENT_DATA_MESSAGE).toMatch(/no title or meta description/i);
  });

  it('maps an unsafe model output to its own 502 message, without leaking the reason', async () => {
    const { status, body } = await read(new UnsafeSeoSuggestionOutputError('html'));
    expect(status).toBe(502);
    expect(body).toEqual({ error: UNSAFE_OUTPUT_MESSAGE });
    expect(JSON.stringify(body)).not.toMatch(/html|reason|keyword/i);
  });

  it('keeps the existing mappings: invalid shape, site fetch failure, configuration', async () => {
    expect(await read(new InvalidSeoSuggestionOutputError())).toMatchObject({
      status: 502,
      body: { error: INVALID_OUTPUT_MESSAGE },
    });
    const site = await read(new SiteFetchError('http_error', 'Fetch failed: 429 Too Many Requests'));
    expect(site.status).toBe(502);
    expect(site.body).toEqual({ error: 'Fetch failed: 429 Too Many Requests' }); // not an ai_error token
    const config = await read(new SeoSuggestionConfigurationError('GEMINI_MODEL is not set'));
    expect(config.status).toBe(503);
    expect(config.body).toEqual({ error: 'ai_error:config_missing' });
  });

  it('sends provider failures to the client only as fixed tokens', async () => {
    const quota = await read({ statusCode: 429, message: 'You exceeded your current quota' });
    expect(quota).toMatchObject({ status: 502, body: { error: 'ai_error:quota_or_rate_limit' } });
    const secretError = new Error('request failed key=AIzaSyFAKEFAKEFAKEFAKEFAKEFAKE12345 prompt=hidden');
    const leaked = await read(secretError);
    expect(JSON.stringify(leaked.body)).not.toMatch(/AIza|prompt|hidden/);
    expect(leaked.body.error).toMatch(/^ai_error:[a-z_]+$/);
  });

  it('logs the host only, never the full URL or query string', async () => {
    for (const error of [
      new InsufficientPageDataError(),
      new SiteFetchError('timeout', "The site didn't respond within 8 seconds.", 'deadline'),
    ]) {
      const { logged } = await read(error);
      expect(logged.length).toBeGreaterThan(0);
      expect(JSON.stringify(logged)).not.toContain('SECRET');
      expect(JSON.stringify(logged)).toContain('example.com');
    }
  });

  it('logs the unsafe-output reason for operators', async () => {
    const { logged } = await read(new UnsafeSeoSuggestionOutputError('applied_claim'));
    expect(JSON.stringify(logged)).toContain('applied_claim');
  });
});
