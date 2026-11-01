import { describe, expect, it } from 'vitest';
import { AI_ERROR_COPY } from '../errors';
import {
  SUGGESTION_ERROR_COPY,
  copyButtonLabel,
  isUnchangedSuggestion,
  suggestionErrorMessage,
} from '../seo-suggestion-copy';

describe('suggestionErrorMessage', () => {
  it('has panel wording for exactly the same codes as the shared chat copy', () => {
    expect(Object.keys(SUGGESTION_ERROR_COPY).sort()).toEqual(Object.keys(AI_ERROR_COPY).sort());
  });

  it('REGRESSION: never says a "message" failed to send inside the suggestions panel', () => {
    for (const copy of Object.values(SUGGESTION_ERROR_COPY)) {
      expect(copy).not.toMatch(/message failed to send/i);
      expect(copy).not.toMatch(/\bmessage\b/i);
    }
    expect(suggestionErrorMessage('ai_error:provider_failed')).toBe(
      'The AI provider returned an error while generating suggestions. Try again in a moment.',
    );
  });

  it('maps every known code, including a code embedded in a JSON body', () => {
    for (const code of Object.keys(SUGGESTION_ERROR_COPY)) {
      expect(suggestionErrorMessage(`ai_error:${code}`)).toBe(
        SUGGESTION_ERROR_COPY[code as keyof typeof SUGGESTION_ERROR_COPY],
      );
    }
    expect(suggestionErrorMessage('{"error":"ai_error:quota_or_rate_limit"}')).toBe(
      SUGGESTION_ERROR_COPY.quota_or_rate_limit,
    );
  });

  it('passes ordinary server messages through unchanged', () => {
    expect(suggestionErrorMessage('Fetch failed: 404 Not Found')).toBe('Fetch failed: 404 Not Found');
    expect(suggestionErrorMessage('Rate limit exceeded. Try again shortly.')).toBe(
      'Rate limit exceeded. Try again shortly.',
    );
  });
});

describe('isUnchangedSuggestion', () => {
  it('is true only when the suggestion equals the current text (ignoring outer whitespace)', () => {
    expect(isUnchangedSuggestion('Same title', 'Same title')).toBe(true);
    expect(isUnchangedSuggestion('  Same title ', 'Same title')).toBe(true);
    expect(isUnchangedSuggestion('Old title', 'New title')).toBe(false);
    expect(isUnchangedSuggestion(null, 'New title')).toBe(false);
    expect(isUnchangedSuggestion('Same title', 'Same Title')).toBe(false);
  });
});

describe('copyButtonLabel', () => {
  it('keeps the SEO acronym in capitals', () => {
    expect(copyButtonLabel('SEO title', false)).toBe('Copy SEO title');
    expect(copyButtonLabel('SEO title', true)).toBe('Copied SEO title');
    expect(copyButtonLabel('meta description', false)).toBe('Copy meta description');
  });
});
