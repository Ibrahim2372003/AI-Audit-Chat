import { test, expect, type Page } from '@playwright/test';

/**
 * The homepage flow, end to end in a real browser: type a URL, get a report
 * ordered by priority, copy a fix, recheck the page.
 *
 * /api/audit is stubbed here. The endpoint's own behaviour (typed errors,
 * limits, the report mapping) is covered by unit tests against the real
 * handler; this spec is about the page a visitor actually sees, and a stub
 * keeps it from depending on an external website being up or on what that
 * site's HTML happens to contain today.
 */

const REPORT = {
  url: 'https://example.com',
  finalUrl: 'https://example.com/',
  fetchedAt: '2026-12-13T00:00:00.000Z',
  truncated: false,
  score: 20,
  tags: {
    title: 'Example Domain',
    description: null,
    canonical: null,
    robots: 'noindex',
    ogTitle: null,
    ogImage: null,
    twitterCard: null,
  },
  findings: [
    { label: 'Title tag present', pass: true, value: 'Example Domain' },
    { label: 'Meta description present', pass: false, value: null },
    { label: 'Canonical link present', pass: false, value: null },
    { label: 'Title length within 10-60 chars', pass: true, value: '14 chars (not scored)' },
  ],
  actions: [
    {
      id: 'robots-noindex',
      severity: 'critical',
      title: 'The page tells crawlers not to index it',
      detail: 'The robots meta tag served is "noindex".',
      fix: '<meta name="robots" content="index, follow" />',
      fixLabel: 'Replace the robots meta tag',
      points: 0,
      affectsScore: false,
    },
    {
      id: 'missing-description',
      severity: 'high',
      title: 'Add a meta description',
      detail: 'With no meta description, search engines write their own snippet.',
      fix: '<meta name="description" content="One sentence about this page." />',
      fixLabel: 'HTML for <head>',
      points: 20,
      affectsScore: true,
    },
    {
      id: 'missing-canonical',
      severity: 'medium',
      title: 'Add a canonical link',
      detail: 'Without a canonical URL, the same content can compete with itself.',
      fix: '<link rel="canonical" href="https://example.com/" />',
      fixLabel: 'HTML for <head>',
      points: 15,
      affectsScore: true,
    },
  ],
  summary: { total: 3, critical: 1, high: 1, medium: 1, low: 0, pointsAvailable: 35 },
  notes: [],
};

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

test('audits a URL and shows the fixes in priority order', async ({ page }) => {
  const consoleErrors = trackConsoleErrors(page);
  const bodies: unknown[] = [];

  await page.route('**/api/audit', async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(REPORT),
    });
  });

  await page.goto('/');

  await page.getByLabel('Page URL').fill('example.com');
  await page.getByRole('button', { name: 'Audit page' }).click();

  // The bare domain was turned into a fetchable URL before it was sent.
  await expect.poll(() => bodies).toEqual([{ url: 'https://example.com' }]);

  await expect(page.getByLabel('Score 20 out of 100').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: '3 fixes, in this order' })).toBeVisible();

  const items = page
    .getByRole('list', { name: 'Fixes in priority order' })
    .getByRole('listitem');
  await expect(items).toHaveCount(3);

  // Critical first, then the scored ones by weight, and the advisory one is
  // labelled as not scored rather than dressed up as a hard rule.
  await expect(items.nth(0)).toContainText('The page tells crawlers not to index it');
  await expect(items.nth(0)).toContainText('Critical');
  await expect(items.nth(0)).toContainText('Not scored');
  await expect(items.nth(1)).toContainText('Add a meta description');
  await expect(items.nth(1)).toContainText('+20 points');

  // The snippet to paste is on screen, next to a copy button.
  await expect(items.nth(2).locator('pre')).toContainText(
    '<link rel="canonical" href="https://example.com/" />',
  );
  await expect(
    page.getByRole('button', { name: 'Copy Add a canonical link' }),
  ).toBeVisible();

  // Recheck runs the same audit again.
  await page.getByRole('button', { name: 'Recheck this page' }).click();
  await expect.poll(() => bodies.length).toBe(2);

  expect(consoleErrors, consoleErrors.join('\n')).toEqual([]);
});

test('shows the server error in place and offers a retry', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('pageerror', (error) => consoleErrors.push(error.message));

  let calls = 0;
  await page.route('**/api/audit', async (route) => {
    calls += 1;
    await route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'http_error', message: 'Fetch failed: 403 Forbidden' },
      }),
    });
  });

  await page.goto('/');
  await page.getByLabel('Page URL').fill('https://example.com');
  await page.getByRole('button', { name: 'Audit page' }).click();

  // Next's route announcer also has role=alert, so match on the message.
  const alert = page.getByRole('alert').filter({ hasText: 'Fetch failed' });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('Fetch failed: 403 Forbidden');

  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => calls).toBe(2);

  expect(consoleErrors).toEqual([]);
});

test('rejects an address that is not a URL without calling the API', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/audit', async (route) => {
    calls += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  await page.goto('/');
  await page.getByLabel('Page URL').fill('not a url');
  await page.getByRole('button', { name: 'Audit page' }).click();

  await expect(page.locator('#audit-url-error')).toContainText(/does not look like a url/i);
  expect(calls).toBe(0);
});

test('keeps the chat reachable at its own route', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Open the chat assistant' }).click();
  await expect(page).toHaveURL(/\/audit-chat$/);
  await expect(page.getByPlaceholder(/paste a url to audit/i)).toBeVisible();
});
