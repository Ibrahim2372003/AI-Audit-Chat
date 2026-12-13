import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cookies } from 'next/headers';

import { SavedReport } from '@/components/history/SavedReport';
import { loadSavedAuditView } from '@/lib/history/view';
import { displayUrl, formatSavedAt, kindLabel } from '@/lib/history/format';
import { VISITOR_COOKIE, sessionFromCookieValue } from '@/lib/session/visitor-session';

/**
 * One saved report, read back as it was when it ran.
 *
 * The lookup takes the id from the URL and the visitor id from the signed
 * cookie, and the query matches on both (lib/db/prisma-store.ts), so another
 * visitor's id resolves to "not found" rather than to their report.
 */

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'SEO Audit — saved report',
  robots: { index: false, follow: false },
};

function Frame({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col px-4 pb-10">
      <div className="px-1 pt-8">
        <Link href="/history" className="text-xs text-[#7C9CFF] underline underline-offset-2">
          &larr; Your history
        </Link>
      </div>
      {children}
    </main>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-6 rounded-lg border border-[#262B36] bg-[#12151C] px-4 py-4">
      <h2 className="text-sm font-semibold text-[#E7E9EE]">{title}</h2>
      <div className="mt-2 space-y-2 text-sm leading-relaxed text-[#8891A3]">{children}</div>
    </div>
  );
}

export default async function SavedAuditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const jar = await cookies();
  const visitorId = sessionFromCookieValue(jar.get(VISITOR_COOKIE)?.value);
  const view = await loadSavedAuditView(visitorId, id);

  if (!view.enabled) {
    return (
      <Frame>
        <Notice title="History isn't enabled yet">
          <p>Saved reports need a database. This deployment has none configured.</p>
        </Notice>
      </Frame>
    );
  }

  if (!view.ok) {
    return (
      <Frame>
        <Notice title="That report could not be loaded just now">
          <p>The database did not answer. Reload to try again; audits still run either way.</p>
        </Notice>
      </Frame>
    );
  }

  if (!view.audit) notFound();

  const audit = view.audit;

  return (
    <Frame>
      <div className="mt-6 px-1">
        <p className="text-[11px] font-medium uppercase tracking-wide text-[#8891A3]">
          {kindLabel(audit.kind)} audit · {formatSavedAt(audit.createdAt)}
        </p>
        <h1 className="mt-1 break-all font-mono text-sm text-[#E7E9EE]">
          {displayUrl(audit.finalUrl ?? audit.url)}
        </h1>
      </div>
      <SavedReport audit={audit} />
    </Frame>
  );
}
