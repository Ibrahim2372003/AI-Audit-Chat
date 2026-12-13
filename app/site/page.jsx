'use client';

import { useState } from 'react';
import Link from 'next/link';

import { AuditForm } from '../../components/audit/AuditForm';
import { SiteReport } from '../../components/audit/SiteReport';
import { buildSiteReport } from '../../lib/audit/site-report';
import { runSiteAudit } from '../../lib/audit/site-run';

/**
 * Site mode: one site in, one report across its pages out.
 *
 * Two steps, on purpose. POST /api/site only finds the pages (a sitemap, or
 * the homepage's links), then this page audits each one through /api/audit a
 * few at a time. One serverless request cannot fetch and score ten pages
 * inside its time limit, and a page that fails here becomes a failed row in
 * the report instead of taking the whole report down with it.
 */

const CONCURRENCY = 3;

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
  const { response, body } = await postJson('/api/audit', url);
  if (!response.ok || !body || !Array.isArray(body.actions)) {
    throw new AuditRequestError(
      (body && body.error && body.error.message) || 'The audit failed. Try again in a moment.',
      (body && body.error && body.error.code) || null,
    );
  }
  return body;
}

export default function SiteAuditPage() {
  const [phase, setPhase] = useState('idle'); // idle | scanning | auditing | ready | error
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [report, setReport] = useState(null);
  const [failure, setFailure] = useState(null);
  const [currentUrl, setCurrentUrl] = useState('');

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

    setProgress({ done: 0, total: discovery.urls.length });
    setPhase('auditing');

    const outcomes = await runSiteAudit({
      urls: discovery.urls,
      audit: auditPage,
      concurrency: CONCURRENCY,
      onProgress: ({ done, total }) => setProgress({ done, total }),
    });

    setReport(buildSiteReport({ discovery, outcomes }));
    setPhase('ready');
  }

  const busy = phase === 'scanning' || phase === 'auditing';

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
          The site&rsquo;s sitemap is read first, then up to 10 of its pages are checked one by
          one. You get a score for the site, every page with its own fixes, and the issues that
          show up across pages grouped together.
        </p>

        <AuditForm
          onSubmit={(url) => void scan(url)}
          busy={busy}
          initialUrl={phase === 'ready' || phase === 'error' ? currentUrl : ''}
          label="Site URL"
          buttonLabel="Audit site"
          busyLabel={phase === 'scanning' ? 'Finding pages…' : 'Auditing…'}
          hint="Public sites only. Up to 10 pages are read, starting with the sitemap."
        />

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
                : `Audited ${progress.done} of ${progress.total} pages…`}
            </p>
          </div>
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
          <SiteReport
            report={report}
            rechecking={false}
            onRecheck={() => void scan(currentUrl)}
          />
        )}
      </div>

      <footer className="mt-auto border-t border-[#262B36] pt-12">
        <p className="text-xs leading-relaxed text-[#8891A3]">
          Only the HTML the server sends is checked. Tags added by JavaScript, and the
          X-Robots-Tag HTTP header, are not seen. Reports are not stored.
        </p>
        <p className="mt-2 text-xs text-[#8891A3]">
          <Link href="/" className="text-[#7C9CFF] underline underline-offset-2">
            Audit a single page
          </Link>{' '}
          instead.
        </p>
      </footer>
    </main>
  );
}
