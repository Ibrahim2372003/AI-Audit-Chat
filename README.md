# Audit Chat — instant SEO page audit, plus a whole-site audit

Paste a public page URL and get a structured SEO report back: a 0–100 score,
the checks behind it, and a prioritised list of what to fix with the exact
HTML to paste in. One click rechecks the same page. `/site` does the same for a
whole site: it reads the site's sitemap, audits up to 10 of its pages, and
groups the issues that repeat across pages. The streaming AI chat that can talk
the findings through is still there, at `/audit-chat`.

Built as a FlyRank internship capstone (FE2 track).

**Production URL:** https://ai-audit-chat.vercel.app

## Screenshots

Not committed to the repo: the deployed site at
https://ai-audit-chat.vercel.app is the reference, and a report on
`https://example.com` (a page that genuinely scores 20/100) shows the whole
flow in one screen.

## What it actually does

1. You paste a URL on the homepage. No sign-in, no API key, no model call.
2. The server fetches the page and extracts the SEO-relevant tags — title,
   meta description, canonical, robots, Open Graph, Twitter card — then scores
   them out of 100 against a fixed checklist.
3. The report orders the fixes by what to do first: severity, then what is
   worth more of the score. Each one carries the snippet to paste and a copy
   button. Checks the score does not count (title length, a `noindex` robots
   tag) are labelled **Not scored**, so an advisory check is never dressed up
   as a hard rule.
4. **Recheck this page** runs the same audit again on the same URL.
5. Everything the report says about the page comes from the HTML the server
   returned. If the URL redirected, or the page was bigger than the 2 MB cap,
   the report says so above the fixes instead of quietly reporting on
   something else.
6. The chat at `/audit-chat` uses the same audit runner and adds plain-language
   interpretation, plus an optional AI metadata-suggestion action. The chat
   needs a provider key; the homepage report does not.
7. `/site` audits a whole site in two steps. `POST /api/site` only *finds* the
   pages: it reads `/sitemap.xml`, follows a sitemap index (first 3 child
   sitemaps), falls back to a sitemap declared in `robots.txt`, and finally to
   the links on the homepage. It returns the full normalised, de-duplicated
   page list (ranked shallowest first). Choose up to 10 pages, with the first
   ten selected by default. The browser audits selected pages through
   `POST /api/site-audit`, six at a time, and assembles one report. Progress
   shows each page's state and a rough time estimate based on completed pages:
   - a site score (the mean of the pages that answered, rounded),
   - a table of every audited page with its score and fix count, each row
     expandable to that page's own fix list,
   - the issues grouped across pages ("Add a meta description on 7 of 10
     pages", with the pages listed), most repeated first,
   - a page that could not be read shown as a failed row, not as a zero.

## Run it locally

```bash
git clone <your-repo-url>
cd audit-chat
npm install
cp .env.example .env.local   # only needed for the chat; see below
npm run dev                  # http://localhost:3000
```

The homepage report works with **no environment variables at all**. Only the
chat and the AI suggestions need a provider.

### AI provider setup (Gemini, no paid credits required for development)

The default provider is Google Gemini, called server-side through
`@ai-sdk/google` (see `lib/ai/model.ts`). The key never reaches the browser.

1. Create an API key in [Google AI Studio](https://aistudio.google.com/apikey).
2. In `.env.local`, set `GOOGLE_GENERATIVE_AI_API_KEY` to that key.
3. Set `GEMINI_MODEL` to a model ID **shown in your own AI Studio model
   list** that has free-tier quota on your account. `.env.example` ships
   `gemini-3.5-flash-lite` as a starting point taken from Google's public
   pricing page; that is not a guarantee it is available to you.
4. Restart `npm run dev` (Next.js only reads `.env.local` at startup).

**Free-tier quotas and model availability change, and they vary by account
and country.** Check your actual access and limits in AI Studio rather than
relying on this README. Google's free tier is subject to per-minute and
per-day limits, and free-tier content may be used to improve Google's
products, so don't send sensitive pages while testing on it.

To use Anthropic instead (requires prepaid API credits), set
`AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY`.

If the key or model is missing, quota is exhausted, or the provider rejects
the request, the chat shows a designed error banner. The server logs a
redacted one-line summary (provider, model, error class, HTTP status) and
never logs keys, headers, or request bodies.

### Tests

```bash
npm test            # Vitest + React Testing Library
npx tsc --noEmit    # TypeScript
npm run build       # production build (Next.js)
npm run test:e2e    # Playwright: chat flow, page flow, site flow, form states, recheck
```

The Playwright suite runs in CI on every push (`.github/workflows/test.yml`
installs Chromium, builds, and starts the app). It covers the chat end to end
against the real route, and the homepage and site pages against a stubbed
`/api/audit` and `/api/site` so the UI tests do not depend on an external
website being up.

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `AI_PROVIDER` | No | `google` (default) or `anthropic`. Chat and suggestions only. |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Yes, for `google` | Gemini API key from Google AI Studio. Server-side only. |
| `GEMINI_MODEL` | Yes, for `google` | Gemini model ID. No built-in default on purpose: use one confirmed in your AI Studio account. |
| `ANTHROPIC_API_KEY` | Yes, for `anthropic` | Calls Claude via `@ai-sdk/anthropic`. Requires prepaid credits. |
| `ANTHROPIC_MODEL` | No | Defaults to `claude-sonnet-4-6`. |
| `NODE_ENV` | No — set automatically | Next.js sets this itself (`development`/`production`). The chat route checks it to disable the `?sabotage=` manual-QA switch outside development. |
| `DATABASE_URL` | No | Postgres connection string (pooled, on serverless). One half of the switch that turns saved history on. |
| `SESSION_SECRET` | No | At least 16 characters; signs the anonymous visitor cookie. The other half. |

With a missing key or model, `/api/audit-chat` returns a 503 and the chat shows
a designed error banner, not a crash. `POST /api/audit` never reads these.

## Saved history (optional)

With `DATABASE_URL` and `SESSION_SECRET` both set, a visitor gets their own
saved audits and chat transcript at `/history`, keyed by a signed httpOnly
cookie minted on their first audit. With either one missing, nothing here
exists: audits and the chat behave exactly as they did before persistence, and
`/history` says history is not enabled. That is deliberate, so this can ship
before a database does.

```bash
# once, with both variables in .env.local
npm run db:push        # creates the three tables
```

- **What is stored**: the report JSON the page rendered (so reopening it shows
  what the visitor saw), the score, the URL, and the chat's text turns. No IP,
  no email, no name: the cookie's random id is the whole identity.
- **Isolation** is in the queries, not in a check afterwards. Every read in
  `lib/db/prisma-store.ts` matches on `visitorId` in its WHERE clause, so an id
  on its own resolves nothing; `lib/db/__tests__/prisma-store.test.ts` asserts
  the exact arguments of each call so a later "simplification" cannot quietly
  drop the scope.
- **Degradation**: every function in `lib/db/history.ts` returns a value instead
  of throwing, and gives up after 3 seconds, so a database that is slow or down
  costs the audit nothing but its history entry. The audit response carries a
  `history: { enabled, saved, id }` stamp the UI reads.
- Clearing cookies loses the history; changing `SESSION_SECRET` signs everyone
  out of theirs (the rows stay, the cookie stops verifying).

## Architecture overview

```
app/
  page.jsx                     homepage: URL form + report (no model call)
  site/page.jsx                site mode: discovery, then one audit per page
  audit-chat/page.jsx          the chat, at its own route
  api/audit/route.ts           POST { url } -> scored report + action list
  api/site/route.ts            POST { url } -> pages to audit, and why the rest were skipped
  api/audit-chat/route.ts      POST chat: rate limit -> validate -> stream
  api/seo-suggestions/route.ts rate-limited, safe-fetch-backed suggestion endpoint
  api/history/audits/route.ts  POST the finished site report -> saved to the visitor's history
  history/page.tsx             the visitor's own audits and chat transcript
  history/[id]/page.tsx        one saved report, read back as it ran
  layout.jsx, error.tsx, audit-chat/error.tsx   shell and route error boundaries
components/
  audit/AuditForm.tsx          URL form: validation, bare-domain normalising, busy state
  audit/AuditReport.tsx        score header, priority list, recheck
  audit/SiteReport.tsx         site score, issues grouped across pages, per-page rows
  audit/ActionList.tsx         one card per fix, with the snippet and copy button
  audit/CopyButton.tsx         clipboard with a visible fallback when refused
  chat/AuditChat.tsx           the chat UI (rendered by app/audit-chat/page.jsx)
  chat/tool-parts/             typed renderers for each tool-call state
  chat/tool-parts/MetaTagsFindingsCard.tsx  the pass/fail table, reused by the report
  hero/ShaderHero.tsx          raw WebGL fragment shader hero
lib/
  audit/run-audit.ts           the one place a URL is fetched, parsed and scored
  audit/report.ts              score + findings -> prioritised action list (no scoring)
  audit/discover.ts            sitemap / robots.txt / homepage-link discovery, capped at 10
  audit/discovery-types.ts     the discovery shape and copy, free of server-only imports
  audit/site-run.ts            the browser-side queue: 3 audits at once, failures kept as rows
  audit/site-report.ts         page reports -> site score and issues grouped across pages
  audit/http.ts                the status-code map and JSON envelope both routes share
  ai/tools/fetch-meta-tags.ts  the chat's tool, a thin wrapper over run-audit
  ai/model.ts                  provider/model selection (server-side env)
  ai/errors.ts                 provider-error classification + safe client codes
  ai/seo-suggestions.ts        audit-backed structured suggestion generation
  security/                    rate-limit.ts, validate-input.ts, ssrf.ts (destination policy),
                               safe-fetch.ts (guarded fetch), site-fetch-error.ts (typed errors)
  db/client.ts                 the Prisma singleton, and the switch that turns history on
  db/prisma-store.ts           the only module that talks to Postgres (visitor-scoped queries)
  db/history.ts                the app-facing API: never throws, gives up after 3 s
  db/chat-transcript.ts        chat UI messages -> the turns worth saving
  session/visitor-session.ts   signed httpOnly visitor cookie: sign, verify, mint
  history/view.ts              the three states the history pages render
tests/e2e/                     Playwright: audit-chat, homepage-audit, site-audit specs
```

**Stack**: Next.js (App Router) + the Vercel AI SDK (`ai`, `@ai-sdk/react`,
`@ai-sdk/google`, `@ai-sdk/anthropic`) for the streaming chat, Tailwind for
styling, Vitest + React Testing Library + axe-core for tests, Playwright for
end-to-end, raw WebGL (no Three.js) for the hero.

**Why the report and the chat share a runner.** `lib/audit/run-audit.ts` is the
only code that fetches a page. `lib/ai/tools/fetch-meta-tags.ts` (what the model
calls) and `app/api/audit/route.ts` (what the homepage calls) both delegate to
it, so a change to fetching, extraction or scoring cannot land in one path and
miss the other. `lib/audit/report.ts` is deliberately separate from scoring: the
score is a presence checklist with fixed weights, the action list also carries
things the score ignores, and every action records which of the two it came
from.

## Decisions worth explaining

- **The audit does not touch a model.** The score, the findings and the action
  list are deterministic functions of the fetched HTML. That is why the
  homepage works with no key configured, why it cannot be rate-limited by a
  provider, and why the same page always produces the same report. The AI is an
  optional extra on the chat and suggestions paths, never a dependency of the
  report.
- **Raw WebGL for the shader hero, not Three.js/R3F.** The hero is one
  fullscreen fragment shader with three uniforms — Three.js's scene graph,
  camera, and renderer abstractions would add real bundle weight for something
  this doesn't need. Zero new dependencies for it.
- **Site mode is two requests, not one crawl.** A serverless function cannot
  fetch and score ten pages inside its time limit, so `POST /api/site` only
  discovers the pages and the browser audits them through the existing
  `POST /api/site-audit`, six at a time. That keeps one code path for scoring,
  keeps a slow page from timing out the whole scan, and makes a per-page
  failure a row in the report instead of a dead request. The cost is honest and
  visible: a site scan is up to 10 page audits, and the report says how many pages it read.
- **The site score only covers pages that answered.** A failed page is shown as
  failed and excluded from the mean, not counted as a zero, because "3 of 10
  pages 404'd" is information the average would destroy.
- **In-memory rate limiting, not a Redis-backed service.** Deliberately the
  minimal, dependency-free option: works within a warm serverless instance
  (stops a casual abuse loop from one IP), but doesn't coordinate across cold
  starts or multiple instances. Defaults are 20 chat and suggestions requests,
  30 single-page audits, 100 site-page audits, and 10 site-discovery requests
  per hour. Set
  `AUDIT_PAGE_RATE_LIMIT_PER_HOUR`, `SITE_PAGE_AUDIT_RATE_LIMIT_PER_HOUR`, and
  `SITE_DISCOVERY_RATE_LIMIT_PER_HOUR` to tune them. A 429 identifies its bucket
  and reset time. The site-page bucket is selected by this public endpoint, not by a
  server-only signal, so callers can request it directly; it is not an access
  control or a guarantee against deliberate use of the larger limit.
- **Accessibility fixes driven by real math, not guesswork.** Contrast ratios
  were computed with the actual WCAG relative-luminance formula before any
  color was chosen (see `AUDIT.md`) — including catching a real bug where one
  component used an entirely different, mismatched light-theme palette left
  over from an earlier draft, rendering a heading at a 1.07 contrast ratio
  (effectively invisible) until it was found and fixed.

## How AI tools built this — specifics, not platitudes

This project was built through an extended, iterative session with
Claude (Anthropic), with the human reviewing, redirecting, and
explicitly correcting course multiple times. Specific, verifiable
instances, not a generic "AI helped write code" claim:

- **The AI caught and fixed real bugs it introduced itself**, and said so
  plainly rather than hiding it: a synthetic-event bug (`e.currentTarget`
  read inside a `setTimeout`, which React can null out before the
  callback fires — a real, subtle React gotcha, not a typo); a scrim-math
  edit that silently deleted a `mouseX` assignment during a DPR-cap
  change, caught only by re-reading the file rather than trusting the
  diff; a broken third-party test package (`vitest-axe`'s own
  `extend-expect` entry ships as a literal empty file) diagnosed and
  replaced with a ~10-line hand-written matcher instead of being patched
  around.
- **The AI refused to fabricate results it couldn't produce.** Repeatedly
  declined to invent Lighthouse scores, WAVE results, or screenshots when
  no browser was available in its working environment — instead
  documented the constraint plainly, gave exact commands to run for real,
  and incorporated the human's actual pasted results (real Lighthouse
  numbers, real WAVE contrast-error counts) once provided, rather than
  guessing at what they'd say in advance.
- **The human corrected scope creep and drift explicitly**, multiple
  times — redirecting the AI away from a scratch/sandbox copy of the
  project back to the real one, insisting on inspection-before-changes,
  and rejecting a first attempt to state Lighthouse was "unavailable"
  after a real result had already been provided.
- **Every claim of "passing" in this README is backed by a command that
  was actually run** in the process of building it (`npm test`,
  `npx tsc --noEmit`, `npm run build`), not asserted from confidence.
  Where something couldn't be verified — a live URL, a real device's
  frame rate, WAVE's specific flagged elements beyond the totals given —
  this document says so instead of implying otherwise.

## Production hygiene

- **Rate limiting**: configurable hourly limits per client IP (`x-forwarded-for`),
  in-memory, checked before the request body is parsed. Defaults: 20 chat and
  suggestions / 30 single-page audits / 100 site-page audits / 10 site discovery.
- **Input caps**: `lib/security/validate-input.ts` for chat messages (40
  messages, 4,000 characters per part); a 2,048-character URL cap on
  `/api/audit`, `/api/site-audit` and `/api/site`. All reject before any fetch or model call.
- **No diagnostic leakage**: site-fetch failures return a typed code and a
  fixed user-safe message. Resolved addresses, ports, status details and raw
  network text stay in server logs.
- Both are wired into the routes and covered by real tests
  (`lib/security/__tests__/`, `app/api/audit/__tests__/`), not just described
  here.

## Known gaps — stated plainly, not smoothed over

- **SSRF protection is defence in depth, not a guarantee, and this should not
  be called production-safe for untrusted traffic.** Fetches go through
  `lib/security/safe-fetch.ts`: http/https only, ports 80/443 only, no
  credentials in URLs, private/loopback/link-local/CGNAT/multicast/reserved
  IPv4 and IPv6 ranges blocked (including IPv4-mapped/NAT64/6to4 forms), and
  the destination address is validated **at connect time** (so a DNS answer
  that changes between check and connection cannot bypass it). Redirects are
  followed manually (max 5) and each hop is re-validated. There is an 8 s total
  deadline, a 2 MiB decoded-body cap (bodies are truncated, not rejected,
  because the tags we parse are near the top), and 2xx plus `text/html` checks.
  Limits that remain: no outbound allow-list or egress proxy, so protection
  relies on this application-level check; only the standard ports are allowed;
  IP-range lists are maintained by hand and need review as standards change;
  the in-memory rate limit is per-instance only and the endpoints have no
  authentication; the guard has been exercised by local-socket tests, not
  against a real hostile DNS server.
- **Only server-rendered HTML is checked.** Tags added by JavaScript and the
  `X-Robots-Tag` HTTP header are invisible to this tool. A page that builds its
  head in the browser can look emptier here than it really is, and the report
  says so rather than implying the tags are missing from the live page.
- **The checklist is small and fixed**: six presence checks plus title length
  and robots directives. It is not a crawl, it does not check content quality,
  internal linking, Core Web Vitals or indexing status, and a high score is not
  a ranking promise.
- **Site mode is a sample, not a crawl.** At most 10 pages are read, ranked
  shallowest first, so a 500-page site gets its homepage and top sections
  checked, not all of it. The report says so. A sitemap served as a `.gz` file
  is not read (the guarded fetch does not gunzip a payload), so those sites
  fall back to the homepage links. Query strings are dropped as duplicates,
  `www.` and the bare domain count as one site, and login/cart/search/admin
  paths are skipped by design.
- **No persistence.** Reports are not stored, there is no history and no
  compare-to-last-time. That is phase 2, not an oversight.
- **WAVE and a real keyboard-only pass**: WAVE was run once by the human
  (0 errors, 6 contrast errors, 1 small-text alert) and every flagged element
  was traced to a real cause and fixed — but no confirmation re-run has
  happened yet. The manual keyboard walkthrough described in `AUDIT.md` has not
  been performed.
- **Real device frame-rate for the shader hero** was never measured — only the
  code-level mitigations (capped DPR, pause-on-hidden, reduced-motion fallback)
  are verified, not an actual FPS number from a phone.
- **The Gemini chat path is verified locally, not in the deployed
  environment** (the deployment has no provider key set), and free-tier quotas
  change without notice.

## Deployment

Deployed on Vercel from `main`; a push to `main` builds and deploys.

1. Framework preset: Next.js, no extra config.
2. Environment variables (Production, and Preview if wanted):
   `GOOGLE_GENERATIVE_AI_API_KEY` and `GEMINI_MODEL` (or the Anthropic
   equivalents). Optional: the homepage report works without them.
3. `POST /api/audit` needs a Node.js runtime (it uses `node:http`/`node:dns`
   for the guarded fetch), which the route declares explicitly.

## Git history

Work-in-progress commits are worth squashing before a public release, with
[Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) style
messages (`feat:`, `fix:`, `test:`, `docs:`). Do that before the final push,
since rewriting history after Vercel has already deployed from a branch can
desync the two.
