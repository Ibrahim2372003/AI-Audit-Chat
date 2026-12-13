import { MAX_PAGES } from './discovery-types';

export function initialSelection(urls: string[], cap = MAX_PAGES): string[] {
  return urls.slice(0, Math.max(0, cap));
}

export function toggleSelection(selected: string[], url: string, checked: boolean, cap = MAX_PAGES): string[] {
  if (!checked) return selected.filter((item) => item !== url);
  if (selected.includes(url) || selected.length >= cap) return selected;
  return [...selected, url];
}

export type PageAuditState = 'queued' | 'checking' | 'done' | 'failed';

export function summarizeSelection(allUrls: string[], selectedUrls: string[]): { checked: number; leftOut: number } {
  const selected = new Set(selectedUrls);
  return { checked: allUrls.filter((url) => selected.has(url)).length, leftOut: allUrls.filter((url) => !selected.has(url)).length };
}
