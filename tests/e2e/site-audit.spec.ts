import { test, expect, type Page } from '@playwright/test';

/**
 * Site mode end to end: one site in, a report across its pages out.
 *
 * /api/site and /api/site-audit are stubbed here. What this spec covers is the
 * flow a visitor sees: page selection, per-page progress, the site score,
 * grouped issues, failures and named exclusions.
 */

const DISCOVERY = {
  siteUrl: 'https://example.com',
  origin: 'https://example.com',
  source: 'sitemap',
  urls: ['https://example.com/', 'https://example.com/pricing', 'https://example.com/blog', 'https://example.com/about'],
  excluded: [{ url: 'https://example.com/cart', reason: 'blocked-path' }],
  excludedCounts: { 'blocked-path': 1 },
  considered: 5,
  notes: ['Read 3 URLs from https://example.com/sitemap.xml.'],
};

function report(url: string, score: number, withTitleFix: boolean) {
  const actions = [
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
  ];
  if (withTitleFix) {
    actions.unshift({
      id: 'missing-title',
      severity: 'critical',
      title: 'Add a title tag',
      detail: 'The page has no <title>.',
      fix: '<title>What this page is about</title>',
      fixLabel: 'HTML for <head>',
      points: 20,
      affectsScore: true,
    });
  }

  return {
    url,
    finalUrl: url,
    fetchedAt: '2026-12-13T00:00:00.000Z',
    truncated: false,
    score,
    tags: {
      title: withTitleFix ? null : 'A title',
      description: null,
      canonical: null,
      robots: null,
      ogTitle: null,
      ogImage: null,
      twitterCard: null,
    },
    findings: [
      { label: 'Title tag present', pass: !withTitleFix, value: withTitleFix ? null : 'A title' },
      { label: 'Meta description present', pass: false, value: null },
    ],
    actions,
    summary: {
      total: actions.length,
      critical: withTitleFix ? 1 : 0,
      high: 1,
      medium: 0,
      low: 0,
      pointsAvailable: 40,
    },
    notes: [],
  };
}

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    // A page that failed on purpose logs "Failed to load resource"; that is the
    // scenario under test, not a bug in the page.
    if (msg.type() === 'error' && !msg.text().includes('Failed to load resource')) {
      errors.push(msg.text());
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

test('audits a site, groups the repeated issues and expands one page', async ({ page }) => {
  const consoleErrors = trackConsoleErrors(page);
  const audited: string[] = [];

  await page.route('**/api/site', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(DISCOVERY),
    });
  });

  await page.route('**/api/site-audit', async (route) => {
    const url = (route.request().postDataJSON() as { url: string }).url;
    audited.push(url);

    if (url.endsWith('/pricing')) await new Promise((resolve) => setTimeout(resolve, 250));

    if (url.endsWith('/blog')) {
      await route.fulfill({
        status: 504,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'timeout', message: "The site didn't respond within 8 seconds." },
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(report(url, url.endsWith('/pricing') ? 50 : 80, url.endsWith('/pricing'))),
    });
  });

  await page.goto('/site');

  await page.getByLabel('Site URL').fill('example.com');
  await page.getByRole('button', { name: 'Audit site' }).click();

  // Discovery shows all pages with the first ten selected by default. The user can deselect pages before starting.
  await expect(page.getByLabel('Select https://example.com/about')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Select https://example.com/', exact: true })).toBeChecked();
  await page.getByLabel('Select https://example.com/about').uncheck();
  await page.getByRole('button', { name: 'Audit 3 selected pages' }).click();
  await expect(page.getByRole('region', { name: 'Page scan progress' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Page scan progress' })).toContainText(/Queued|Checking|Done|Failed/);
  await expect(page.getByRole('status')).toContainText(/pages checked/);

  // The bare domain was normalized and each selected page is audited once.
  await expect
    .poll(() => [...audited].sort())
    .toEqual([
      'https://example.com/',
      'https://example.com/blog',
      'https://example.com/pricing',
    ]);

  // A site score that covers the two pages that answered, not the one that failed.
  await expect(page.getByText('65/100')).toBeVisible();
  await expect(page.getByText(/3 pages checked, 1 failed/)).toBeVisible();

  // The issue that repeats across pages is one entry, named as such.
  await expect(
    page.getByRole('heading', { name: 'Add a meta description on 2 of 2 pages' }),
  ).toBeVisible();

  // The page table, with the failed page shown as failed rather than as a zero.
  const rows = page.getByRole('row');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(3)).toContainText('Failed');

  // A page expands into its own fix list.
  await page.getByRole('button', { name: 'Show fixes for https://example.com/pricing' }).click();
  const fixes = page.getByRole('list', { name: 'Fixes in priority order' });
  await expect(fixes.getByRole('listitem')).toHaveCount(2);
  await expect(fixes.getByText('Add a title tag')).toBeVisible();
  await expect(fixes.locator('pre').first()).toContainText('<title>');

  // The page that was not audited is named with its reason.
  await expect(page.getByText('2 pages were not audited')).toBeVisible();
  await page.getByText('2 pages were not audited').click();
  await expect(page.getByText('https://example.com/cart')).toBeVisible();
  await expect(page.getByText('https://example.com/about')).toBeVisible();
  await expect(page.getByText('not selected for this scan')).toBeVisible();

  expect(consoleErrors, consoleErrors.join('\n')).toEqual([]);
});

test('caps the rendered page picker while keeping the full discovery count', async ({ page }) => {
  const urls = Array.from({ length: 2000 }, (_, index) => `https://example.com/page-${index}`);
  await page.route('**/api/site', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...DISCOVERY, urls, considered: urls.length, excluded: [], excludedCounts: {} }),
    });
  });

  await page.goto('/site');
  await page.getByLabel('Site URL').fill('example.com');
  await page.getByRole('button', { name: 'Audit site' }).click();

  await expect(page.getByText('2000 pages found.')).toBeVisible();
  await expect(page.getByText('Showing the first 50 of 2000 pages.')).toBeVisible();
  await expect(page.getByRole('checkbox')).toHaveCount(50);
  await expect(page.getByLabel('Select https://example.com/page-1999')).toHaveCount(0);
});

test('shows why a site scan failed and offers a retry', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/site', async (route) => {
    calls += 1;
    await route.fulfill({
      status: 422,
      contentType: 'application/json',
      body: JSON.stringify({
        error: { code: 'blocked_destination', message: "That address can't be audited." },
      }),
    });
  });

  await page.goto('/site');
  await page.getByLabel('Site URL').fill('http://169.254.169.254/');
  await page.getByRole('button', { name: 'Audit site' }).click();

  const alert = page.getByRole('alert').filter({ hasText: "can't be audited" });
  await expect(alert).toBeVisible();
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => calls).toBe(2);
});

test('is reachable from the homepage and back again', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Audit a whole site' }).click();
  await expect(page).toHaveURL(/\/site$/);
  await expect(page.getByLabel('Site URL')).toBeVisible();

  await page.getByRole('link', { name: 'Audit a single page' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel('Page URL')).toBeVisible();
});
