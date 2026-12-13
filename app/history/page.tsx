import type { ReactNode } from 'react';
import Link from 'next/link';
import { cookies } from 'next/headers';

import { VISITOR_COOKIE, sessionFromCookieValue } from '@/lib/session/visitor-session';
import { loadHistoryView } from '@/lib/history/view';
import { displayUrl, formatSavedAt, kindLabel, scoreColor } from '@/lib/history/format';

/**
 * The visitor's own history: the audits they ran and the chat they had.
 *
 * Scoped by the signed cookie alone. No cookie, or a cookie that does not
 * verify, means an empty page rather than an error, and a database that is
 * down means "could not load" rather than a 500, because the audits themselves
 * still work without history.
 */

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'SEO Audit — your history',
  description: 'The audits you have run and your chat transcript, kept on this browser only.',
  robots: { index: false, follow: false },
};

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-6 rounded-lg border border-[#262B36] bg-[#12151C] px-4 py-4">
      <h2 className="text-sm font-semibold text-[#E7E9EE]">{title}</h2>
      <div className="mt-2 space-y-2 text-sm leading-relaxed text-[#8891A3]">{children}</div>
    </div>
  );
}

export default async function HistoryPage() {
  const jar = await cookies();
  const visitorId = sessionFromCookieValue(jar.get(VISITOR_COOKIE)?.value);
  const view = await loadHistoryView(visitorId);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-4 pb-10">
      <div className="px-1 pb-2 pt-10">
        <p className="text-xs font-semibold uppercase tracking-widest text-[#7C9CFF]">History</p>
        <h1 className="mt-2 max-w-lg text-2xl font-semibold leading-tight text-[#E7E9EE] sm:text-3xl">
          What you have audited
        </h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#8891A3]">
          Saved reports and chat messages are tied to this browser&rsquo;s anonymous
          session cookie. Nothing is shared with anyone else, and clearing your
          cookies clears this page.
        </p>
      </div>

      {!view.enabled && (
        <Notice title="History isn't enabled yet">
          <p>
            Saved reports need a database. Set <code className="text-[#E7E9EE]">DATABASE_URL</code> and{' '}
            <code className="text-[#E7E9EE]">SESSION_SECRET</code> to switch history on.
          </p>
          <p>Audits and the chat assistant work either way.</p>
          <p>
            <Link href="/" className="text-[#7C9CFF] underline underline-offset-2">
              Audit a page
            </Link>{' '}
            or{' '}
            <Link href="/site" className="text-[#7C9CFF] underline underline-offset-2">
              a whole site
            </Link>
            .
          </p>
        </Notice>
      )}

      {view.enabled && !view.ok && (
        <Notice title="Your history could not be loaded just now">
          <p>
            The database did not answer. Audits still run and the chat still
            replies; your saved reports are not lost, they just cannot be read
            this moment. Reload to try again.
          </p>
        </Notice>
      )}

      {view.enabled && view.ok && (
        <>
          <section aria-labelledby="audits-heading" className="mt-8">
            <h2 id="audits-heading" className="text-sm font-semibold text-[#E7E9EE]">
              Saved audits
            </h2>

            {view.audits.length === 0 ? (
              <p className="mt-2 text-sm leading-relaxed text-[#8891A3]">
                No saved audits yet.{' '}
                <Link href="/" className="text-[#7C9CFF] underline underline-offset-2">
                  Audit a page
                </Link>{' '}
                and it will show up here.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {view.audits.map((audit) => {
                  const colour = scoreColor(audit.score);
                  return (
                    <li key={audit.id}>
                      <Link
                        href={`/history/${audit.id}`}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#262B36] bg-[#12151C] px-4 py-3 hover:border-[#7C9CFF]/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C9CFF]"
                      >
                        <span className="min-w-0">
                          <span className="block break-all font-mono text-sm text-[#E7E9EE]">
                            {displayUrl(audit.finalUrl ?? audit.url)}
                          </span>
                          <span className="mt-1 block text-xs text-[#8891A3]">
                            {kindLabel(audit.kind)} audit · {formatSavedAt(audit.createdAt)}
                            {audit.kind === 'site' && audit.pageCount !== null
                              ? ` · ${audit.pageCount} page${audit.pageCount === 1 ? '' : 's'}`
                              : ''}
                          </span>
                        </span>
                        <span
                          className="shrink-0 rounded-full px-3 py-1 text-sm font-semibold"
                          style={{ color: colour, backgroundColor: `${colour}1A` }}
                        >
                          {audit.score === null ? 'No score' : `${audit.score}/100`}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-labelledby="transcript-heading" className="mt-10">
            <h2 id="transcript-heading" className="text-sm font-semibold text-[#E7E9EE]">
              Chat transcript
            </h2>

            {view.turns.length === 0 ? (
              <p className="mt-2 text-sm leading-relaxed text-[#8891A3]">
                No chat messages saved yet.{' '}
                <Link href="/audit-chat" className="text-[#7C9CFF] underline underline-offset-2">
                  Open the chat assistant
                </Link>
                .
              </p>
            ) : (
              <ol className="mt-3 space-y-3">
                {view.turns.map((turn) => (
                  <li key={turn.id} className="rounded-lg border border-[#262B36] bg-[#12151C] px-4 py-3">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-[#8891A3]">
                      {turn.role === 'user' ? 'You' : 'Assistant'} · {formatSavedAt(turn.createdAt)}
                    </p>
                    <p className="mt-1 whitespace-pre-line break-words text-sm leading-relaxed text-[#E7E9EE]">
                      {turn.content}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}

      <footer className="mt-auto border-t border-[#262B36] pt-12">
        <p className="text-xs leading-relaxed text-[#8891A3]">
          <Link href="/" className="text-[#7C9CFF] underline underline-offset-2">
            Audit a page
          </Link>{' '}
          ·{' '}
          <Link href="/site" className="text-[#7C9CFF] underline underline-offset-2">
            Audit a whole site
          </Link>{' '}
          ·{' '}
          <Link href="/audit-chat" className="text-[#7C9CFF] underline underline-offset-2">
            Chat assistant
          </Link>
        </p>
      </footer>
    </main>
  );
}
