/**
 * Deterministic checks on model-written SEO suggestions, applied after the shape
 * check (seo-suggestion-schema.ts) and before anything is returned to the client.
 *
 * Deliberately narrow: each rule targets something that is reliably wrong in a meta
 * title/description or in the model's explanation, rather than trying to judge
 * "quality" with broad text filters (which would reject good suggestions):
 *
 *  - control_characters : newlines/tabs/etc. in any field;
 *  - html               : tag-shaped markup in any field;
 *  - url                : scheme URLs (http://, javascript:, data:text/...) or
 *                         www.-prefixed hosts in a SUGGESTED title/description.
 *                         Bare domains such as "Node.js" or "example.com" are allowed;
 *  - applied_claim      : a RATIONALE saying the change was made/published/applied
 *                         ("I have updated your title", "has been published");
 *  - keyword_stuffing   : the same word repeated 3+ times in a title or 5+ in a
 *                         description, or the same two-word phrase 3+ times.
 *
 * A suggestion identical to the page's current text (a valid "keep as is" decision)
 * is exempt from the content rules (html/url/keyword_stuffing): the page already ships
 * that text, so rejecting it would turn a good existing title into an error.
 */

import type { z } from 'zod';
import type { SeoSuggestionContentSchema } from './seo-suggestion-schema';

export type UnsafeSuggestionReason =
  | 'control_characters'
  | 'html'
  | 'url'
  | 'applied_claim'
  | 'keyword_stuffing';

// Derived from the schema, so it always matches what the schema actually validates.
type SuggestedContent = z.infer<typeof SeoSuggestionContentSchema>;

type CurrentValues = { title: string | null; description: string | null };

// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;
const HTML_MARKUP = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>|<!--/i;
const SCHEME_URL = /\b(?:https?:\/\/|ftp:\/\/|file:\/\/|javascript:|vbscript:|data:(?:text|image|application)\/)/i;
const WWW_HOST = /\bwww\.[\p{L}\p{N}-]+\.\p{L}{2,}/iu;

const APPLIED_CLAIMS: RegExp[] = [
  /\b(?:i|we)(?:'ve|\s+have|\s+had)?\s+(?:already\s+|now\s+|just\s+)?(?:updated|changed|applied|published|edited|modified|rewritten|rewrote|replaced|deployed|saved)\b/i,
  /\b(?:has|have|had)\s+(?:already\s+|now\s+|just\s+)?been\s+(?:updated|changed|applied|published|edited|modified|rewritten|replaced|deployed|saved)\b/i,
  /\b(?:applied|published|deployed|saved)\s+(?:it\s+|this\s+|them\s+)?(?:to|on)\s+(?:your|the)\s+(?:live\s+)?(?:site|website|page)\b/i,
];

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'your', 'you', 'are', 'this', 'that', 'from', 'our', 'all',
  'can', 'not', 'has', 'have', 'will', 'more', 'about', 'into', 'than', 'their', 'what',
]);

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function isStuffed(
  text: string,
  { minWordLength, maxWordRepeats, maxPhraseRepeats }: { minWordLength: number; maxWordRepeats: number; maxPhraseRepeats: number },
): boolean {
  const tokens = words(text);
  const wordCounts = new Map<string, number>();
  for (const token of tokens) {
    if (token.length < minWordLength || STOP_WORDS.has(token)) continue;
    wordCounts.set(token, (wordCounts.get(token) ?? 0) + 1);
  }
  if ([...wordCounts.values()].some((count) => count >= maxWordRepeats)) return true;

  const phraseCounts = new Map<string, number>();
  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (STOP_WORDS.has(tokens[i]) || STOP_WORDS.has(tokens[i + 1])) continue;
    const phrase = `${tokens[i]} ${tokens[i + 1]}`;
    phraseCounts.set(phrase, (phraseCounts.get(phrase) ?? 0) + 1);
  }
  return [...phraseCounts.values()].some((count) => count >= maxPhraseRepeats);
}

const TITLE_STUFFING = { minWordLength: 3, maxWordRepeats: 3, maxPhraseRepeats: 3 };
const DESCRIPTION_STUFFING = { minWordLength: 4, maxWordRepeats: 5, maxPhraseRepeats: 3 };

function sameText(a: string, b: string | null): boolean {
  return b !== null && a.trim() === b.trim();
}

function checkSuggested(
  text: string,
  current: string | null,
  stuffing: typeof TITLE_STUFFING,
): UnsafeSuggestionReason | null {
  if (CONTROL_CHARACTERS.test(text)) return 'control_characters';
  if (sameText(text, current)) return null; // valid "keep as is" decision
  if (HTML_MARKUP.test(text)) return 'html';
  if (SCHEME_URL.test(text) || WWW_HOST.test(text)) return 'url';
  if (isStuffed(text, stuffing)) return 'keyword_stuffing';
  return null;
}

function checkRationale(text: string): UnsafeSuggestionReason | null {
  if (CONTROL_CHARACTERS.test(text)) return 'control_characters';
  if (HTML_MARKUP.test(text)) return 'html';
  if (APPLIED_CLAIMS.some((pattern) => pattern.test(text))) return 'applied_claim';
  return null;
}

/** Returns why the suggestion must be rejected, or null when it is acceptable. */
export function findUnsafeSuggestionReason(
  content: SuggestedContent,
  current: CurrentValues,
): UnsafeSuggestionReason | null {
  return (
    checkSuggested(content.title.suggested, current.title, TITLE_STUFFING) ??
    checkSuggested(content.description.suggested, current.description, DESCRIPTION_STUFFING) ??
    checkRationale(content.title.rationale) ??
    checkRationale(content.description.rationale)
  );
}
