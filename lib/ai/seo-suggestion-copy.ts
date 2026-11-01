import { parseAiErrorCode, type AiErrorCode } from './errors';

/**
 * User-facing wording for the SEO suggestions panel. The shared AI_ERROR_COPY is
 * written for the chat ("...that message failed to send"), which is wrong here:
 * generating suggestions does not send a message.
 */
export const SUGGESTION_ERROR_COPY: Record<AiErrorCode, string> = {
  config_missing:
    "AI suggestions aren't configured on this server (the provider key or model is missing).",
  auth_invalid:
    "The AI provider rejected the server's credentials, so suggestions are unavailable right now.",
  credits_exhausted:
    'The AI provider has no credits or quota available, so suggestions are unavailable right now.',
  quota_or_rate_limit:
    "The AI provider's rate limit or free-tier quota was reached. Wait a minute and retry; if it keeps happening, the daily quota may be used up.",
  region_unsupported:
    "The AI provider reports its free tier isn't available from where this server runs, so suggestions are unavailable.",
  model_unavailable:
    "The configured AI model wasn't found or isn't available to this key, so suggestions are unavailable.",
  provider_unavailable:
    'The AI provider is temporarily unavailable or overloaded. Retry in a moment.',
  provider_failed:
    'The AI provider returned an error while generating suggestions. Try again in a moment.',
};

/** Maps a server error string to panel wording; plain messages pass through unchanged. */
export function suggestionErrorMessage(responseError: string): string {
  const code = parseAiErrorCode(responseError);
  return code ? SUGGESTION_ERROR_COPY[code] : responseError;
}

/** True when the model decided to keep the page's current text. */
export function isUnchangedSuggestion(current: string | null, suggested: string): boolean {
  return current !== null && current.trim() === suggested.trim();
}

/** Keeps acronyms intact ("SEO title"), unlike lower-casing a display label. */
export function copyButtonLabel(name: string, copied: boolean): string {
  return copied ? `Copied ${name}` : `Copy ${name}`;
}
