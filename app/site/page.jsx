'use client';

import { useState } from 'react';
import Link from 'next/link';

import { AuditForm } from '../../components/audit/AuditForm';
import { SiteReport } from '../../components/audit/SiteReport';
import { buildSiteReport } from '../../lib/audit/site-report';
import { estimateRemainingMs, formatRemainingTime, runSiteAudit } from '../../lib/audit/site-run';
import { initialSelection, summarizeSelection, toggleSelection } from '../../lib/audit/site-selection';
import { MAX_PAGES } from '../../lib/audit/discovery-types';

/**
 * Site mode: one site in, one report across its pages out.
 *
 * Two steps, on purpose. POST /api/site only finds the pages. The user picks
 * up to ten, and this page audits each through /api/site-audit, six at a time.
 * A page that fails becomes a failed row instead of taking the whole report
 * down with it.
 */

const CONCURRENCY = 6;
const MAX_RENDERED_PICKER_PAGES = 50;

class AuditRequestError extends Error {
  constructor(message, code = null) {
    super(message);
    this.name = 'AuditRequestError';
    this.code = code;
  }
}

async function postJson(path, url) {
  let response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
  } catch {
    throw new AuditRequestError(
      "Couldn't reach the audit service. Check your connection and try again.",
      'network_error',
    );
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { response, body };
}

async function discover(target) {
  const { response, body } = await postJson('/api/site', target);
  if (!response.ok || !body || !Array.isArray(body.urls)) {
    throw new AuditRequestError(
      (body && body.error && body.error.message) || 'The site scan failed. Try again in a moment.',
      (body && body.error && body.error.code) || null,
    );
  }
  return body;
}

async function auditPage(url) {
  const { response, body } = await postJson('/api/site-audit', url);
  if (!response.ok || !body || !Array.isArray(body.actions)) {
    throw new AuditRequestError(
      (body && body.error && body.error.message) || 'The audit failed. Try again in a moment.',
      (body && body.error && body.error.code) || null,
    );
  }
  return body;
}

/**
 * Hands the finished site report to the history endpoint.
 *
 * Failure is silent on purpose: with no database (or one that is down) the
 * endpoint answers `{ history: { enabled: false } }` and the report on screen
 * is unaffected. Saving is a bonus, never a step the visitor waits on.
 */
async function saveSiteReport(report) {
  try {
    const response = await fetch('/api/history/audits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'site', report }),
    });
    const body = await response.json();
    return (body && body.history) || null;
  } catch {
    return null;
  }
}

export default function SiteAuditPage() {
  const [phase, setPhase] = useState('idle'); // idle | scanning | selecting | auditing | ready | error
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [report, setReport] = useState(null);
  const [failure, setFailure] = useState(null);
  const [currentUrl, setCurrentUrl] = useState('');
  const [discovery, setDiscovery] = useState(null);
  const [selectedUrls, setSelectedUrls] = useState([]);
  const [pageStates, setPageStates] = useState({});
  const [saved, setSaved] = useState(null);

  async function scan(target) {
    setCurrentUrl(target);
    setFailure(null);
    setReport(null);
    setProgress({ done: 0, total: 0 });
    setPhase('scanning');

    let discovery;
    try {
      discovery = await discover(target);
    } catch (error) {
      setFailure({ message: error.message, code: error.code ?? null, notes: [] });
      setPhase('error');
      return;
    }

    if (discovery.urls.length === 0) {
      setFailure({
        message:
          'No pages could be found for that site. Nothing readable was at its sitemap, its robots.txt or its homepage.',
        code: 'no_pages',
        notes: discovery.notes ?? [],
      });
      setPhase('error');
      return;
    }

    setDiscovery(discovery);
    const selected = initialSelection(discovery.urls);
    setSelectedUrls(selected);
    setPageStates(Object.fromEntries(discovery.urls.map((url) => [url, selected.includes(url) ? 'queued' : 'not selected'])));
    setPhase('selecting');
  }

  async function startAudit(urls = selectedUrls) {
    if (!discovery || urls.length === 0) return;
    setProgress({ done: 0, total: urls.length });
    setPageStates(Object.fromEntries(discovery.urls.map((url) => [url, urls.includes(url) ? 'queued' : 'not selected'])));
    setPhase('auditing');

    const outcomes = await runSiteAudit({
      urls,
      onStart: ({ url }) => setPageStates((states) => ({ ...states, [url]: 'checking' })),
      audit: auditPage,
      concurrency: CONCURRENCY,
      onProgress: ({ done, total, url, state, elapsedMs }) => {
        setProgress({ done, total, elapsedMs });
        setPageStates((states) => ({ ...states, [url]: state }));
      },
    });

    const selectedSet = new Set(urls);
    const excluded = discovery.urls.filter((url) => !selectedSet.has(url)).map((url) => ({ url, reason: 'not-selected' }));
    const reportDiscovery = {
      ...discovery,
      urls,
      excluded: [...discovery.excluded, ...excluded],
      excludedCounts: { ...discovery.excludedCounts, 'not-selected': excluded.length },
    };
    const siteReport = buildSiteReport({ discovery: reportDiscovery, outcomes });
    setReport(siteReport);
    setPhase('ready');
    setSaved(await saveSiteReport(siteReport));
  }

  const busy = phase === 'scanning' || phase === 'auditing';
  const selectionSummary = discovery ? summarizeSelection(discovery.urls, selectedUrls) : null;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-4 pb-10">
      <h1 className="sr-only">SEO site audit</h1>

      <div className="px-1 pb-2 pt-10">
        <p className="text-xs font-semibold uppercase tracking-widest text-[#7C9CFF]">Site audit</p>
        <p className="mt-2 max-w-lg text-2xl font-semibold leading-tight text-[#E7E9EE] sm:text-3xl">
          Read a whole site, then fix what repeats.
        </p>
      </div>

      <div className="pt-4">
        <p className="max-w-xl text-sm leading-relaxed text-[#8891A3]">
          The site&rsquo;s page list is found first. Choose up to 10 to check, then get a site score,
          each page&rsquo;s fixes, and issues grouped across the pages.
        </p>

        <AuditForm
          onSubmit={(url) => void scan(url)}
          busy={busy}
          initialUrl={phase === 'ready' || phase === 'error' ? currentUrl : ''}
          label="Site URL"
          buttonLabel="Audit site"
          busyLabel={phase === 'scanning' ? 'Finding pages…' : 'Auditing…'}
          hint="Public sites only. Choose up to 10 pages after discovery."
        />

        {phase === 'selecting' && discovery && (
          <section aria-label="Choose pages to audit" className="mt-5 rounded-lg border border-[#262B36] bg-[#12151C] p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#E7E9EE]">Choose pages</h2>
                <p className="mt-1 text-xs text-[#8891A3]">{discovery.urls.length} pages found. Select up to {MAX_PAGES}; the first {Math.min(MAX_PAGES, discovery.urls.length)} are selected by default.</p>
              </div>
              <span className="text-xs text-[#E7E9EE]">{selectedUrls.length}/{MAX_PAGES} selected</span>
            </div>
            <ul className="mt-3 max-h-80 space-y-2 overflow-y-auto">
              {discovery.urls.slice(0, MAX_RENDERED_PICKER_PAGES).map((url) => {
                const checked = selectedUrls.includes(url);
                return <li key={url} className="flex min-w-0 items-start gap-2 rounded-md border border-[#262B36] px-2 py-2">
                  <input type="checkbox" aria-label={`Select ${url}`} checked={checked} disabled={!checked && selectedUrls.length >= MAX_PAGES} onChange={(event) => setSelectedUrls((current) => toggleSelection(current, url, event.target.checked))} className="mt-1 h-4 w-4 shrink-0 accent-[#7C9CFF]" />
                  <span className="min-w-0 break-all font-mono text-xs leading-relaxed text-[#E7E9EE]">{url}</span>
                </li>;
              })}
            </ul>
            {discovery.urls.length > MAX_RENDERED_PICKER_PAGES && <p className="mt-2 text-xs text-[#8891A3]">Showing the first {MAX_RENDERED_PICKER_PAGES} of {discovery.urls.length} pages.</p>}
            <button type="button" disabled={selectedUrls.length === 0} onClick={() => void startAudit()} className="mt-3 w-full rounded-md bg-[#7C9CFF] px-4 py-2.5 text-sm font-semibold text-[#12151C] disabled:opacity-50">
              Audit {selectedUrls.length} selected {selectedUrls.length === 1 ? 'page' : 'pages'}
            </button>
            {selectionSummary && selectionSummary.leftOut > 0 && <p className="mt-2 text-xs text-[#8891A3]">{selectionSummary.leftOut} found pages will be left out of this scan.</p>}
          </section>
        )}

        {busy && (
          <div
            role="status"
            aria-live="polite"
            className="mt-6 flex items-center gap-3 rounded-lg border border-[#262B36] bg-[#12151C] px-4 py-3"
          >
            <span
              aria-hidden="true"
              className="h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-[#E8B44D] border-t-transparent"
            />
            <p className="min-w-0 break-all text-sm text-[#E7E9EE]">
              {phase === 'scanning'
                ? `Finding pages on ${currentUrl}…`
                : `${progress.done} of ${progress.total} pages checked. ${formatRemainingTime(estimateRemainingMs(progress.done, progress.total, progress.elapsedMs))}`}
            </p>
          </div>
        )}

        {phase === 'auditing' && discovery && (
          <section aria-label="Page scan progress" className="mt-4 rounded-lg border border-[#262B36] bg-[#12151C] p-3">
            <ul className="max-h-80 space-y-2 overflow-y-auto">
              {selectedUrls.map((url) => <li key={url} className="flex items-start justify-between gap-3 border-b border-[#262B36] pb-2 text-xs last:border-0">
                <span className="min-w-0 break-all font-mono text-[#E7E9EE]">{url}</span>
                <span className="shrink-0 text-[#8891A3]">{({ queued: 'Queued', checking: 'Checking', done: 'Done', failed: 'Failed', 'not selected': 'Not selected' })[pageStates[url]] ?? pageStates[url]}</span>
              </li>)}
            </ul>
          </section>
        )}

        {phase === 'error' && failure && (
          <div
            role="alert"
            className="mt-6 rounded-lg border border-[#F0665A]/40 bg-[#F0665A]/10 px-4 py-3"
          >
            <p className="text-sm text-[#E7E9EE]">{failure.message}</p>
            {failure.notes && failure.notes.length > 0 && (
              <ul className="mt-2 space-y-1">
                {failure.notes.map((note) => (
                  <li key={note} className="text-xs leading-relaxed text-[#E8B44D]">
                    {note}
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              onClick={() => void scan(currentUrl)}
              className="mt-3 rounded-md bg-[#F0665A] px-3 py-1.5 text-xs font-semibold text-[#12151C] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F0665A]"
            >
              Try again
            </button>
          </div>
        )}

        {phase === 'ready' && report && (
          <>
            <SiteReport
              report={report}
              rechecking={false}
              onRecheck={() => void scan(currentUrl)}
            />
            {saved?.saved && saved.id && (
              <p className="mt-3 text-xs text-[#8891A3]">
                Saved to your history.{' '}
                <Link
                  href={`/history/${saved.id}`}
                  className="text-[#7C9CFF] underline underline-offset-2"
                >
                  Open the saved report
                </Link>
                .
              </p>
            )}
          </>
        )}
      </div>

      <footer className="mt-auto border-t border-[#262B36] pt-12">
        <p className="text-xs leading-relaxed text-[#8891A3]">
          Only the HTML the server sends is checked. Tags added by JavaScript, and the
          X-Robots-Tag HTTP header, are not seen. Reports are saved to your own
          history when history is enabled.
        </p>
        <p className="mt-2 text-xs text-[#8891A3]">
          <Link href="/" className="text-[#7C9CFF] underline underline-offset-2">
            Audit a single page
          </Link>{' '}
          instead.
        </p>
        <p className="mt-2 text-xs text-[#8891A3]">
          <Link href="/history" className="text-[#7C9CFF] underline underline-offset-2">
            Your saved reports
          </Link>{' '}
          live in this browser&rsquo;s own history.
        </p>
      </footer>
    </main>
  );
}
