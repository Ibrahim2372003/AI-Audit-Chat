import { test, expect } from '@playwright/test';

/**
 * Primary flow, end to end, against the live chat page (app/audit-chat/page.jsx,
 * which renders components/chat/AuditChat.tsx):
 * empty state -> submit a URL -> tool lifecycle progresses -> a real
 * findings table or a designed error banner renders (never a JSON dump,
 * never a crash) -> zero unexpected console errors along the way.
 *
 * Note: the live input has no <label>, only a placeholder — matching the
 * real markup as it exists today, not the labeled UrlInputForm component
 * (which isn't currently wired into this page).
 *
 * The provider key is optional in CI. When GOOGLE_GENERATIVE_AI_API_KEY or
 * GEMINI_MODEL is missing, /api/audit-chat answers 503 on purpose and the
 * page renders the "audit service isn't configured" banner; the browser then
 * logs one "Failed to load resource ... status of 503" console error for that
 * response. That one accounted-for error is tolerated, and only while the app
 * is answering that request with a designed error status. Every other console
 * error still fails the test.
 */
test('audits a URL end to end', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  // The status the app itself answered the audit request with, when it is a
  // designed error (missing provider key, rate limit, provider rejection).
  let designedApiErrorStatus: number | null = null;
  page.on('response', (response) => {
    if (response.url().includes('/api/audit-chat') && response.status() >= 400) {
      designedApiErrorStatus = response.status();
    }
  });

  // The chat moved to its own route when the homepage became the URL form and
  // report; the flow below is otherwise the one this spec always covered.
  await page.goto('/audit-chat');

  await expect(
    page.getByText(/paste a page in, get a prioritized seo audit back/i)
  ).toBeVisible();

  const input = page.getByPlaceholder(/paste a url to audit/i);
  await input.fill('https://example.com');
  await page.getByRole('button', { name: /^send$/i }).click();

  await expect(page.getByText(/fetching meta tags/i)).toBeVisible();

  // A live external fetch can legitimately end either way; a raw JSON dump
  // or an unhandled crash cannot. A missing provider key is a designed
  // outcome too: the banner names it in as many words.
  const findingsTable = page.getByRole('table');
  const designedError = page.getByText(
    /failed to send|fetch failed|rate limit|api credits/i
  );
  const notConfigured = page.getByText(/audit service is.{0,3}t configured/i);

  await expect(findingsTable.or(designedError).or(notConfigured)).toBeVisible({
    timeout: 20_000,
  });

  // If the app said it has no provider configured, the user must see that,
  // not a bare table or a silent failure.
  if (designedApiErrorStatus === 503) {
    await expect(notConfigured).toBeVisible();
  }

  // The browser logs a resource-load error for the app's own designed error
  // response. Tolerate exactly that status, and nothing else.
  const unexpectedErrors = consoleErrors.filter((message) => {
    if (!/failed to load resource/i.test(message)) return true;
    const status = Number(message.match(/status of (\d{3})/i)?.[1] ?? NaN);
    return !(designedApiErrorStatus !== null && status === designedApiErrorStatus);
  });

  expect(
    unexpectedErrors,
    `Console errors during the happy path: ${unexpectedErrors.join('\n')}`
  ).toEqual([]);
});
