'use client';

import { useState, type FormEvent } from 'react';

type Props = {
  onSubmit: (url: string) => void;
  busy?: boolean;
  initialUrl?: string;
  /** Field label. Defaults to the single-page wording. */
  label?: string;
  /** Submit button text when idle. */
  buttonLabel?: string;
  /** Submit button text while a run is in flight. */
  busyLabel?: string;
  /** Helper line under the field. */
  hint?: string;
};

/**
 * Turns what people actually type into a URL worth fetching: "example.com"
 * gets https:// prepended, because the API only accepts http(s) and a bare
 * domain is not a mistake worth bouncing.
 */
export function normaliseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  if (/^[^\s/]+\.[^\s/]+/.test(trimmed)) return `https://${trimmed}`;
  return trimmed;
}

export function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * One field, one button. The same component serves the single-page audit and
 * the site scan, so both accept exactly the same input and reject exactly the
 * same mistakes; only the wording changes.
 */
export function AuditForm({
  onSubmit,
  busy = false,
  initialUrl = '',
  label = 'Page URL',
  buttonLabel = 'Audit page',
  busyLabel = 'Auditing…',
  hint = 'Public pages only. Private, internal and non-HTML addresses are rejected.',
}: Props) {
  const [value, setValue] = useState(initialUrl);
  const [error, setError] = useState<string | null>(null);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;

    const candidate = normaliseUrl(value);
    if (!candidate) {
      setError('Enter a page URL to audit.');
      return;
    }
    if (!isValidHttpUrl(candidate)) {
      setError('That does not look like a URL. Include https:// and a domain, for example https://example.com.');
      return;
    }

    setError(null);
    onSubmit(candidate);
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="mt-6">
      <label htmlFor="audit-url" className="block text-sm font-medium text-[#E7E9EE]">
        {label}
      </label>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <input
          id="audit-url"
          name="url"
          type="text"
          inputMode="url"
          autoComplete="url"
          spellCheck={false}
          placeholder="https://example.com"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          aria-invalid={error ? 'true' : 'false'}
          aria-describedby={error ? 'audit-url-error' : 'audit-url-hint'}
          disabled={busy}
          style={{ fontSize: '16px' }}
          className="min-w-0 flex-1 rounded-md border border-[#262B36] bg-[#12151C] px-3 py-2 font-mono text-[#E7E9EE] outline-none placeholder:text-[#5B6478] focus-visible:border-[#7C9CFF] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C9CFF] disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={busy}
          className="shrink-0 rounded-md bg-[#7C9CFF] px-4 py-2 text-sm font-semibold text-[#12151C] disabled:cursor-wait disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C9CFF]"
        >
          {busy ? busyLabel : buttonLabel}
        </button>
      </div>

      {error ? (
        <p id="audit-url-error" role="alert" className="mt-2 text-sm text-[#F0665A]">
          {error}
        </p>
      ) : (
        <p id="audit-url-hint" className="mt-2 text-xs text-[#8891A3]">
          {hint}
        </p>
      )}
    </form>
  );
}
