'use client';

import { useState } from 'react';
import Link from 'next/link';

import { AuditForm } from '../components/audit/AuditForm';
import { AuditReport } from '../components/audit/AuditReport';
import { ShaderHero } from '../components/hero/ShaderHero';

/**
 * The homepage: one URL in, one report out.
 *
 * Everything shown here comes from POST /api/audit, which fetches the page and
 * scores it deterministically. No model call is involved, so the report works
 * with no provider key configured and never waits on an AI response.
 */
export default function HomePage() {
  const [phase, setPhase] = useState('idle'); // idle | loading | error | ready
  const [report, setReport] = useState(null);
  const [failure, setFailure] = useState(null);
  const [currentUrl, setCurrentUrl] = useState('');
  const [history, setHistory] = useState(null);

  async function audit(target) {
    setCurrentUrl(target);
    setFailure(null);
    setHistory(null);
    setPhase('loading');

    let response;
    try {
      response = await fetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: target }),
      });
    } catch {
      setFailure({
        message: "Couldn't reach the audit service. Check your connection and try again.",
        code: 'network_error',
      });
      setPhase('error');
      return;
    }

    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (!response.ok || !body || !Array.isArray(body.actions)) {
      setFailure({
        message:
          (body && body.error && body.error.message) ||
          'The audit failed. Try again in a moment.',
        code: (body && body.error && body.error.code) || null,
      });
      setPhase('error');
      return;
    }

    setReport(body);
    setHistory(body.history ?? null);
    setPhase('ready');
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-4 pb-10">
      <h1 className="sr-only">SEO page audit</h1>

      <ShaderHero>
        <div className="px-1 pb-6 pt-10">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#7C9CFF]">
            Page audit
          </p>
          <p className="mt-2 max-w-lg text-2xl font-semibold leading-tight text-[#E7E9EE] sm:text-3xl">
            Paste a URL, get the fixes in the order they matter.
          </p>
        </div>
      </ShaderHero>

      <div className="pt-4">
        <p className="max-w-xl text-sm leading-relaxed text-[#8891A3]">
          The page is fetched and its title, description, canonical, robots,
          Open Graph and Twitter tags are checked against a fixed list, scored
          out of 100, and turned into a to-do list with the exact HTML to paste
          in.
        </p>

        <AuditForm
          onSubmit={(url) => void audit(url)}
          busy={phase === 'loading'}
          initialUrl={phase === 'ready' || phase === 'error' ? currentUrl : ''}
        />

        {phase === 'loading' && (
          <div
            role="status"
            aria-live="polite"
            className="mt-6 flex items-center gap-3 rounded-lg border border-[#262B36] bg-[#12151C] px-4 py-3"
          >
            <span
              aria-hidden="true"
              className="h-3 w-3 animate-spin rounded-full border-2 border-[#E8B44D] border-t-transparent"
            />
            <p className="min-w-0 break-all font-mono text-sm text-[#E7E9EE]">
              Auditing {currentUrl}…
            </p>
          </div>
        )}

        {phase === 'error' && failure && (
          <div
            role="alert"
            className="mt-6 rounded-lg border border-[#F0665A]/40 bg-[#F0665A]/10 px-4 py-3"
          >
            <p className="text-sm text-[#E7E9EE]">{failure.message}</p>
            <button
              type="button"
              onClick={() => void audit(currentUrl)}
              className="mt-3 rounded-md bg-[#F0665A] px-3 py-1.5 text-xs font-semibold text-[#12151C] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F0665A]"
            >
              Try again
            </button>
          </div>
        )}

        {phase === 'ready' && report && (
          <>
            <AuditReport
              report={report}
              rechecking={false}
              onRecheck={() => void audit(report.url)}
            />
            {history?.saved && history.id && (
              <p className="mt-3 text-xs text-[#8891A3]">
                Saved to your history.{' '}
                <Link
                  href={`/history/${history.id}`}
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
          Only the HTML the server sends is checked. Tags added by JavaScript,
          and the X-Robots-Tag HTTP header, are not seen, so a page that builds
          its head in the browser can look emptier here than it really is.
          Reports are saved to your own history when history is enabled.
        </p>
        <p className="mt-2 text-xs text-[#8891A3]">
          Want to ask follow-up questions about a page?{' '}
          <Link href="/audit-chat" className="text-[#7C9CFF] underline underline-offset-2">
            Open the chat assistant
          </Link>
          .
        </p>
        <p className="mt-2 text-xs text-[#8891A3]">
          <Link href="/site" className="text-[#7C9CFF] underline underline-offset-2">
            Audit a whole site
          </Link>{" "}
          instead: up to 10 pages, one report.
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
