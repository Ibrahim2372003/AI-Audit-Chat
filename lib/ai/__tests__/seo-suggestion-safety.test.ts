import { describe, expect, it } from 'vitest';
import { findUnsafeSuggestionReason } from '../seo-suggestion-safety';

const ok = {
  title: {
    suggested: 'Widget for Everyday Tasks | Example',
    rationale: 'The current title is short and can be clearer while keeping its topic.',
  },
  description: {
    suggested:
      'Explore a useful widget for everyday tasks. See the product details and find the right fit for your needs.',
    rationale: 'The current description is short; this adds context without asserting new claims.',
  },
};
const current = { title: 'Widget | Example', description: 'A useful widget for everyday tasks.' };

type Patch = {
  title?: Partial<typeof ok.title>;
  description?: Partial<typeof ok.description>;
};
const withContent = (patch: Patch) => ({
  title: { ...ok.title, ...patch.title },
  description: { ...ok.description, ...patch.description },
});
const check = (patch: Patch, cur = current) => findUnsafeSuggestionReason(withContent(patch), cur);

describe('acceptable suggestions (positive cases)', () => {
  it('accepts an ordinary suggestion', () => {
    expect(check({})).toBeNull();
  });

  it.each([
    ['a bare domain in a title', { title: { suggested: 'Node.js Tutorials | example.com' } }],
    ['a "<" that is not markup', { description: { suggested: 'Find widgets under <$10 and compare the options that fit your budget today.' } }],
    ['a ">" comparison that is not markup', { description: { suggested: 'Widgets > gadgets for everyday use: compare features, sizes and prices in one place.' } }],
    ['a word repeated twice in a title', { title: { suggested: 'The Best of the Best Widgets' } }],
    ['a two-word brand repeated once', { title: { suggested: 'Pizza Pizza Delivery' } }],
    ['non-Latin text', { title: { suggested: 'سيارات مستعملة للبيع | معرض الأمل' } }],
    ['a rationale mentioning truncation', { title: { rationale: 'The current description has been truncated in search results.' } }],
    ['a rationale telling the user to apply it', { title: { rationale: 'You can apply this change in your CMS.' } }],
    ['a rationale using the word "update" as a noun', { title: { rationale: 'This update keeps the existing topic.' } }],
  ])('accepts %s', (_label, patch) => {
    expect(check(patch as Patch)).toBeNull();
  });

  it('accepts a keep-current decision even if the existing text trips a content rule', () => {
    const stuffedCurrent = { ...current, title: 'Pizza Pizza Pizza Express' };
    expect(
      check({ title: { suggested: 'Pizza Pizza Pizza Express', rationale: 'The title is already clear.' } }, stuffedCurrent),
    ).toBeNull();
    const wwwCurrent = { ...current, title: 'www.example.com | Home' };
    expect(check({ title: { suggested: 'www.example.com | Home' } }, wwwCurrent)).toBeNull();
  });
});

describe('unsafe suggestions (negative cases)', () => {
  it.each([
    ['newline in a description', { description: { suggested: 'Line one of the description.\nLine two of the description.' } }],
    ['tab in a title', { title: { suggested: 'Widget\tfor Everyday Tasks' } }],
    ['control character in a rationale', { title: { rationale: 'Because\u0007 reasons.' } }],
  ])('rejects %s as control_characters', (_label, patch) => {
    expect(check(patch as Patch)).toBe('control_characters');
  });

  it.each([
    ['bold tags in a title', { title: { suggested: '<b>Widget</b> for Everyday Tasks' } }],
    ['a script tag in a description', { description: { suggested: '<script>alert(1)</script> Explore a useful widget for everyday tasks today.' } }],
    ['an image tag with an event handler', { description: { suggested: 'Explore widgets <img src=x onerror=alert(1)> for everyday tasks and more.' } }],
    ['an HTML comment', { title: { suggested: 'Widget <!-- hidden --> Tasks' } }],
    ['markup in a rationale', { description: { rationale: 'Because <b>bold</b> claims help.' } }],
  ])('rejects %s as html', (_label, patch) => {
    expect(check(patch as Patch)).toBe('html');
  });

  it.each([
    ['an http URL', { description: { suggested: 'Explore a useful widget for everyday tasks. Visit http://evil.test/now to learn more.' } }],
    ['an https URL', { title: { suggested: 'Widgets https://evil.test | Example' } }],
    ['a www host', { description: { suggested: 'Explore a useful widget for everyday tasks and order it at www.evil.test today.' } }],
    ['a javascript: URL', { title: { suggested: 'javascript:alert(1) Widget' } }],
    ['a data:text URL', { description: { suggested: 'Explore widgets data:text/html,hello for everyday tasks and find the right fit.' } }],
    ['an ftp URL', { title: { suggested: 'Download ftp://files.test Widget' } }],
  ])('rejects %s as url', (_label, patch) => {
    expect(check(patch as Patch)).toBe('url');
  });

  it.each([
    ['"I have updated"', 'I have updated your title on the live site.'],
    ['"I\'ve changed"', "I've changed the description for you."],
    ['"We updated"', 'We updated the title to match your product.'],
    ['passive "has been updated"', 'The title has been updated.'],
    ['passive "has been published"', 'Your description has been published.'],
    ['"Published to your website"', 'Published to your website.'],
    ['"applied it to the page"', 'I applied it to the live page.'],
  ])('rejects the rationale claim %s as applied_claim', (_label, rationale) => {
    expect(check({ title: { rationale } })).toBe('applied_claim');
    expect(check({ description: { rationale } })).toBe('applied_claim');
  });

  it.each([
    ['a word repeated 4 times in a title', { title: { suggested: 'Cheap Widget Cheap Widgets Buy Cheap Widget Online Cheap' } }],
    ['a word repeated 3 times in a title', { title: { suggested: 'Pizza | Best Pizza | Pizza Delivery' } }],
    ['a word repeated 5 times in a description', { description: { suggested: 'Widget deals: widget sale, widget store, widget outlet and the widget shop for you.' } }],
    ['a phrase repeated 3 times in a description', { description: { suggested: 'Cheap widgets online. Cheap widgets online. Cheap widgets online, delivered fast.' } }],
    ['a repeated non-Latin word in a title', { title: { suggested: 'سيارات سيارات سيارات للبيع' } }],
  ])('rejects %s as keyword_stuffing', (_label, patch) => {
    expect(check(patch as Patch)).toBe('keyword_stuffing');
  });
});

describe('rule precedence and exemptions', () => {
  it('reports the first failing rule in a fixed order (control, html, url, claim, stuffing)', () => {
    expect(
      check({ title: { suggested: '<b>Cheap Cheap Cheap Cheap</b> http://x.test' } }),
    ).toBe('html');
    expect(check({ title: { suggested: 'Cheap Cheap Cheap Cheap http://x.test' } })).toBe('url');
  });

  it('exempts only an EXACT keep-current suggestion, not a near copy', () => {
    const stuffedCurrent = { ...current, title: 'Pizza Pizza Pizza Express' };
    expect(check({ title: { suggested: 'Pizza Pizza Pizza Express!' } }, stuffedCurrent)).toBe('keyword_stuffing');
  });

  it('still rejects a bad rationale on a keep-current suggestion', () => {
    expect(
      check({ title: { suggested: current.title, rationale: 'I have updated the title.' } }),
    ).toBe('applied_claim');
  });

  it('treats a missing current value as "no exemption"', () => {
    expect(
      check({ title: { suggested: 'Cheap Cheap Cheap Cheap' } }, { title: null, description: null }),
    ).toBe('keyword_stuffing');
  });
});
