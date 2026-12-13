import type { AuditKind } from '@/lib/db/history-store';

/**
 * Display strings for saved rows. Server-rendered only, so there is no
 * hydration mismatch to worry about, and UTC is stated rather than guessed:
 * the visitor's timezone is not known server-side.
 */
const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
  hour12: false,
});

export function formatSavedAt(date: Date): string {
  return `${DATE_FORMAT.format(date)} UTC`;
}

export function kindLabel(kind: AuditKind): string {
  return kind === 'site' ? 'Site' : 'Page';
}

/** A short, readable host + path for a row, without the scheme. */
export function displayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    return `${parsed.host}${path}`;
  } catch {
    return url;
  }
}

export function scoreColor(score: number | null): string {
  if (score === null) return '#8891A3';
  if (score >= 80) return '#4FD1A5';
  if (score >= 50) return '#E8B44D';
  return '#F0665A';
}
