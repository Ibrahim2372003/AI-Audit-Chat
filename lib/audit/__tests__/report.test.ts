import { describe, expect, it } from 'vitest';
import { buildActions, buildAuditReport, buildNotes, summarise } from '../report';
import type { AuditRun } from '../run-audit';
import type { MetaTags } from '../../ai/tools/meta-extract';

const COMPLETE: MetaTags = {
  title: 'A perfectly reasonable page title',
  description: 'A description of the page.',
  canonical: 'https://example.com/',
  robots: 'index, follow',
  ogTitle: 'OG title',
  ogImage: 'https://example.com/i.png',
  twitterCard: 'summary',
};

const EMPTY: MetaTags = {
  title: null,
  description: null,
  canonical: null,
  robots: null,
  ogTitle: null,
  ogImage: null,
  twitterCard: null,
};

function run(tags: Partial<MetaTags> = {}, overrides: Partial<AuditRun> = {}): AuditRun {
  return {
    url: 'https://example.com/',
    finalUrl: 'https://example.com/',
    fetchedAt: '2026-12-13T00:00:00.000Z',
    truncated: false,
    score: 0,
    tags: { ...EMPTY, ...tags },
    findings: [],
    ...overrides,
  };
}

const ids = (tags: Partial<MetaTags>) => buildActions({ ...EMPTY, ...tags }, 'https://example.com/').map((a) => a.id);

describe('buildActions', () => {
  it('produces no actions for a complete page', () => {
    expect(buildActions(COMPLETE, 'https://example.com/')).toEqual([]);
  });

  it('maps every missing tag to one action, none of them duplicated', () => {
    const actions = buildActions(EMPTY, 'https://example.com/');
    const actionIds = actions.map((a) => a.id);
    expect(new Set(actionIds).size).toBe(actionIds.length);
    expect(actionIds).toEqual(
      expect.arrayContaining([
        'missing-title',
        'missing-description',
        'missing-canonical',
        'missing-og-title',
        'missing-og-image',
        'missing-twitter-card',
      ]),
    );
    // A page with no tags at all has no robots meta, so no robots advice.
    expect(actionIds).not.toContain('robots-noindex');
  });

  it('orders by severity first, then by what is worth more of the score', () => {
    const actions = buildActions(EMPTY, 'https://example.com/');
    expect(actions[0].id).toBe('missing-title');
    expect(actions[0].severity).toBe('critical');
    expect(actions[1].id).toBe('missing-description');
    expect(actions[1].severity).toBe('high');

    const severities = actions.map((a) => a.severity);
    const rank = { critical: 0, high: 1, medium: 2, low: 3 } as const;
    const ranks = severities.map((s) => rank[s]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));

    // medium group is ordered 20/15/15-point style by points, descending
    const mediums = actions.filter((a) => a.severity === 'medium');
    expect(mediums.map((a) => a.points)).toEqual([...mediums.map((a) => a.points)].sort((a, b) => b - a));
  });

  it('treats a noindex robots tag as critical without pretending it scores', () => {
    const actions = buildActions({ ...COMPLETE, robots: 'noindex, follow' }, 'https://example.com/');
    const noindex = actions.find((a) => a.id === 'robots-noindex');
    expect(noindex).toBeDefined();
    expect(noindex?.severity).toBe('critical');
    expect(noindex?.affectsScore).toBe(false);
    expect(noindex?.points).toBe(0);
    // the tag that was actually served is quoted, not a generic claim
    expect(noindex?.detail).toContain('noindex, follow');
    expect(noindex?.detail).toMatch(/deliberate/i);
  });

  it('keeps title length advisory: it is measured, never scored', () => {
    const actions = buildActions(
      { ...COMPLETE, title: 'Short' },
      'https://example.com/',
    );
    const length = actions.find((a) => a.id === 'title-length');
    expect(length).toBeDefined();
    expect(length?.affectsScore).toBe(false);
    expect(length?.severity).toBe('low');
    expect(length?.detail).toContain('5 characters');
  });

  it('does not raise the title-length action for a title inside the range', () => {
    expect(ids({ ...COMPLETE, title: 'Exactly ten' })).not.toContain('title-length');
    expect(ids({ ...COMPLETE, title: 'x'.repeat(61) })).toContain('title-length');
    expect(ids({ ...COMPLETE, title: 'x'.repeat(60) })).not.toContain('title-length');
  });

  it('reports an over-long title as over the display cap instead of a made-up number', () => {
    const actions = buildActions({ ...COMPLETE, title: `${'x'.repeat(299)}\u2026` }, 'https://example.com/');
    const length = actions.find((a) => a.id === 'title-length');
    expect(length?.detail).toMatch(/longer than the 300 characters/i);
  });

  it('builds the canonical fix from the URL that was actually read', () => {
    const actions = buildActions(EMPTY, 'https://example.com/pricing?ref=x');
    const canonical = actions.find((a) => a.id === 'missing-canonical');
    expect(canonical?.fix).toContain('href="https://example.com/pricing?ref=x"');
  });

  it('escapes page-controlled text inside a fix snippet', () => {
    const actions = buildActions(
      { ...EMPTY, title: 'Say "hi" & <wave>' },
      'https://example.com/',
    );
    const ogTitle = actions.find((a) => a.id === 'missing-og-title');
    expect(ogTitle?.fix).toContain('&quot;hi&quot; &amp; &lt;wave&gt;');
    expect(ogTitle?.fix).not.toContain('"hi"');
  });

  it('gives every action a non-empty fix and a label for it', () => {
    for (const action of buildActions(EMPTY, 'https://example.com/')) {
      expect(action.fix.trim().length).toBeGreaterThan(0);
      expect(action.fixLabel.trim().length).toBeGreaterThan(0);
      expect(action.detail.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('summarise', () => {
  it('counts by severity and adds up only the scored points', () => {
    const actions = buildActions({ ...EMPTY, robots: 'noindex', title: 'Short' }, 'https://example.com/');
    const summary = summarise(actions);
    expect(summary.total).toBe(actions.length);
    expect(summary.critical + summary.high + summary.medium + summary.low).toBe(actions.length);
    expect(summary.pointsAvailable).toBe(
      actions.filter((a) => a.affectsScore).reduce((sum, a) => sum + a.points, 0),
    );
    // The two advisory actions (noindex, title length) contribute nothing.
    // A short title means the title check is not missing, so the scored
    // actions are description 20 + canonical 15 + og:title 15 + og:image 15
    // + twitter 15 = 80.
    expect(summary.pointsAvailable).toBe(20 + 15 + 15 + 15 + 15);
  });

  it('is all zeroes for a clean page', () => {
    expect(summarise([])).toEqual({
      total: 0,
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      pointsAvailable: 0,
    });
  });
});

describe('buildNotes', () => {
  it('says nothing when the URL did not redirect and the body was complete', () => {
    expect(buildNotes(run())).toEqual([]);
  });

  it('names the redirect target instead of silently reporting on another URL', () => {
    const notes = buildNotes(run({}, { finalUrl: 'https://www.example.com/' }));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('https://www.example.com/');
  });

  it('says the body was cut short when it was', () => {
    const notes = buildNotes(run({}, { truncated: true }));
    expect(notes[0]).toMatch(/larger than the 2 MB limit/i);
  });
});

describe('buildAuditReport', () => {
  it('carries the run, the ordered actions, the summary and the notes', () => {
    const report = buildAuditReport(run({}, { score: 20, truncated: true }));
    expect(report.score).toBe(20);
    expect(report.actions.length).toBeGreaterThan(0);
    expect(report.summary.total).toBe(report.actions.length);
    expect(report.notes).toHaveLength(1);
    expect(report.finalUrl).toBe('https://example.com/');
  });
});
