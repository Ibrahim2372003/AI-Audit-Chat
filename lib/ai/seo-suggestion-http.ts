import {
  classifyAiError,
  describeAiError,
  findSiteFetchError,
  toClientError,
} from './errors';
import {
  InsufficientPageDataError,
  InvalidSeoSuggestionOutputError,
  SeoSuggestionConfigurationError,
  UnsafeSeoSuggestionOutputError,
} from './seo-suggestions';

export const INSUFFICIENT_DATA_MESSAGE =
  'No title or meta description was found on this page, so there is nothing to base suggestions on. ' +
  'Write a first draft yourself, then generate suggestions to refine it.';
export const INVALID_OUTPUT_MESSAGE = 'Suggestions could not be validated. Please try again.';
export const UNSAFE_OUTPUT_MESSAGE =
  "The generated suggestion didn't pass safety checks. Please try again.";

type Logger = Pick<Console, 'warn' | 'error'>;

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'invalid-url';
  }
}

/**
 * Maps anything createSeoSuggestions can throw to a client-safe response. Kept out of
 * the route file because Next.js route modules may only export HTTP handlers and
 * config, and this mapping needs unit tests. Only fixed messages or `ai_error:<code>`
 * tokens ever reach the client, never a raw provider message.
 */
export function suggestionErrorResponse(
  error: unknown,
  url: string,
  logger: Logger = console,
): Response {
  const siteError = findSiteFetchError(error);
  if (siteError) {
    logger.warn('[seo-suggestions] site fetch failed', {
      code: siteError.code,
      host: safeHost(url),
    });
    return Response.json({ error: siteError.message }, { status: 502 });
  }

  if (error instanceof InsufficientPageDataError) {
    logger.warn('[seo-suggestions] page has no title or description; model not called', {
      host: safeHost(url),
    });
    return Response.json({ error: INSUFFICIENT_DATA_MESSAGE }, { status: 422 });
  }

  if (error instanceof SeoSuggestionConfigurationError) {
    logger.error(`[seo-suggestions] AI configuration error: ${error.detail}`);
    return Response.json({ error: toClientError('config_missing') }, { status: 503 });
  }

  if (error instanceof UnsafeSeoSuggestionOutputError) {
    logger.error('[seo-suggestions] suggestion rejected by safety checks', {
      reason: error.reason,
    });
    return Response.json({ error: UNSAFE_OUTPUT_MESSAGE }, { status: 502 });
  }

  if (error instanceof InvalidSeoSuggestionOutputError) {
    logger.error('[seo-suggestions] AI provider returned invalid suggestion data');
    return Response.json({ error: INVALID_OUTPUT_MESSAGE }, { status: 502 });
  }

  logger.error('[seo-suggestions] AI request failed:', {
    code: classifyAiError(error),
    ...describeAiError(error),
  });
  return Response.json({ error: toClientError(classifyAiError(error)) }, { status: 502 });
}
