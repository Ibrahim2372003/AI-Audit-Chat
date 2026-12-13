import type { MetaTags } from '../ai/tools/meta-extract';
import type { AuditRun } from './run-audit';

/**
 * Turning a score into a to-do list.
 *
 * Deliberately a separate module from scoring (lib/ai/tools/meta-extract.ts).
 * Scoring answers "how complete is this page's metadata, out of 100". This
 * module answers a different question: "what should someone change first, and
 * what exactly do they paste in".
 *
 * The separation matters because the two use different rules. The score is a
 * presence checklist with fixed weights. The action list also carries things
 * the score deliberately ignores (a `noindex` robots tag blocks indexing
 * without costing a single point, and title length is measured but not
 * scored). Every action says which of the two it comes from, so an advisory
 * finding is never dressed up as a hard rule:
 *  - affectsScore: true  -> fixing it moves the 0-100 score by `points`
 *  - affectsScore: false -> reported because it matters, not because it scores
 */

export type ActionSeverity = 'critical' | 'high' | 'medium' | 'low';

export type AuditAction = {
  /** Stable id, so the UI and tests can name an action without matching copy. */
  id: string;
  severity: ActionSeverity;
  title: string;
  /** Why it matters, in the audited page's own terms. */
  detail: string;
  /** What to paste in. Always non-empty. */
  fix: string;
  fixLabel: string;
  /** Points this action is worth in the 0-100 score; 0 when it is not scored. */
  points: number;
  affectsScore: boolean;
};

export type AuditSummary = {
  total: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  /** Points still on the table across the scored actions. */
  pointsAvailable: number;
};

export type AuditReport = AuditRun & {
  actions: AuditAction[];
  summary: AuditSummary;
  /** Honest caveats about what this particular run could and could not see. */
  notes: string[];
};

const SEVERITY_RANK: Record<ActionSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

type RuleContext = {
  tags: MetaTags;
  finalUrl: string;
};

type Rule = {
  id: string;
  severity: ActionSeverity;
  points: number;
  affectsScore: boolean;
  applies: (ctx: RuleContext) => boolean;
  build: (ctx: RuleContext) => Pick<AuditAction, 'title' | 'detail' | 'fix' | 'fixLabel'>;
};

/** Escapes a page-controlled value so a pasted snippet stays valid HTML. */
function attr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function originOf(finalUrl: string): string {
  try {
    return new URL(finalUrl).origin;
  } catch {
    return 'https://example.com';
  }
}

/**
 * The fixed rule set. Order here is the tie-break when two actions share a
 * severity and a point value, so the list is stable between runs.
 */
const RULES: Rule[] = [
  {
    id: 'missing-title',
    severity: 'critical',
    points: 20,
    affectsScore: true,
    applies: ({ tags }) => !tags.title,
    build: () => ({
      title: 'Add a title tag',
      detail:
        'The page has no <title>. It is the line search results show and the one the browser tab shows, so every result for this page is missing its headline.',
      fix: '<title>What this page is about, in 60 characters or fewer</title>',
      fixLabel: 'HTML for <head>',
    }),
  },
  {
    id: 'missing-description',
    severity: 'high',
    points: 20,
    affectsScore: true,
    applies: ({ tags }) => !tags.description,
    build: () => ({
      title: 'Add a meta description',
      detail:
        'With no meta description, search engines write their own snippet from page text, and it is usually a worse summary than yours would be.',
      fix: '<meta name="description" content="One sentence, about 150 characters, on what this page offers." />',
      fixLabel: 'HTML for <head>',
    }),
  },
  {
    id: 'robots-noindex',
    severity: 'critical',
    points: 0,
    affectsScore: false,
    applies: ({ tags }) => hasDirective(tags.robots, 'noindex') || hasDirective(tags.robots, 'none'),
    build: ({ tags }) => ({
      title: 'The page tells crawlers not to index it',
      detail: `The robots meta tag served is "${tags.robots}". A noindex page is kept out of search results however good its other tags are. If that is deliberate, there is nothing to fix here.`,
      fix: '<meta name="robots" content="index, follow" />',
      fixLabel: 'Replace the robots meta tag',
    }),
  },
  {
    id: 'missing-canonical',
    severity: 'medium',
    points: 15,
    affectsScore: true,
    applies: ({ tags }) => !tags.canonical,
    build: ({ finalUrl }) => ({
      title: 'Add a canonical link',
      detail:
        'Without a canonical URL, the same content reachable at several addresses (with and without tracking parameters, or on more than one hostname) can compete with itself in search results.',
      fix: `<link rel="canonical" href="${attr(finalUrl)}" />`,
      fixLabel: 'HTML for <head>',
    }),
  },
  {
    id: 'missing-og-title',
    severity: 'medium',
    points: 15,
    affectsScore: true,
    applies: ({ tags }) => !tags.ogTitle,
    build: ({ tags }) => ({
      title: 'Add an Open Graph title',
      detail:
        'Links to this page shared on social platforms and in chat apps fall back to whatever those services can scrape, instead of the title you choose.',
      fix: `<meta property="og:title" content="${attr(tags.title ?? 'What this page is about')}" />`,
      fixLabel: 'HTML for <head>',
    }),
  },
  {
    id: 'missing-og-image',
    severity: 'medium',
    points: 15,
    affectsScore: true,
    applies: ({ tags }) => !tags.ogImage,
    build: ({ finalUrl }) => ({
      title: 'Add an Open Graph image',
      detail:
        'Shared links without an og:image show as a bare text link. A 1200x630 image is the usual size for link previews.',
      fix: `<meta property="og:image" content="${attr(`${originOf(finalUrl)}/social-card.png`)}" />`,
      fixLabel: 'HTML for <head>',
    }),
  },
  {
    id: 'missing-twitter-card',
    severity: 'low',
    points: 15,
    affectsScore: true,
    applies: ({ tags }) => !tags.twitterCard,
    build: () => ({
      title: 'Declare a Twitter card',
      detail:
        'The twitter:card tag picks the shape of the link preview on X and some other apps. Without it, previews are unpredictable.',
      fix: '<meta name="twitter:card" content="summary_large_image" />',
      fixLabel: 'HTML for <head>',
    }),
  },
  {
    id: 'robots-nofollow',
    severity: 'medium',
    points: 0,
    affectsScore: false,
    applies: ({ tags }) => hasDirective(tags.robots, 'nofollow') || hasDirective(tags.robots, 'none'),
    build: ({ tags }) => ({
      title: 'The page tells crawlers not to follow its links',
      detail: `The robots meta tag served is "${tags.robots}". Links on this page are not passed on to the pages they point at. Deliberate for some pages, a mistake on most.`,
      fix: '<meta name="robots" content="index, follow" />',
      fixLabel: 'Replace the robots meta tag',
    }),
  },
  {
    id: 'title-length',
    severity: 'low',
    points: 0,
    affectsScore: false,
    applies: ({ tags }) => !!tags.title && !withinTitleRange(tags.title),
    build: ({ tags }) => {
      const measured = titleLength(tags.title as string);
      return {
        title: 'Bring the title within 10-60 characters',
        detail: measured.clamped
          ? 'The title is longer than the 300 characters this report shows, so it is well past the 60-character range. Search results cut long titles off.'
          : `The title is ${measured.length} characters. Search results cut titles off past about 60, and a title under 10 says little.`,
        fix: '<title>A shorter, more specific title</title>',
        fixLabel: 'Replace the title tag',
      };
    },
  },
];

function hasDirective(robots: string | null, directive: string): boolean {
  if (!robots) return false;
  return robots
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
    .includes(directive);
}

const TITLE_MIN = 10;
const TITLE_MAX = 60;
/** Mirrors TAG_LIMITS.title: past this the displayed title is clamped. */
const TITLE_DISPLAY_CAP = 300;

function titleLength(title: string): { length: number; clamped: boolean } {
  const clamped = title.endsWith('\u2026') && Array.from(title).length >= TITLE_DISPLAY_CAP;
  return { length: Array.from(title).length, clamped };
}

function withinTitleRange(title: string): boolean {
  const { length, clamped } = titleLength(title);
  if (clamped) return false;
  return length >= TITLE_MIN && length <= TITLE_MAX;
}

export function buildActions(tags: MetaTags, finalUrl: string): AuditAction[] {
  const ctx: RuleContext = { tags, finalUrl };
  const actions: AuditAction[] = [];

  for (const rule of RULES) {
    if (!rule.applies(ctx)) continue;
    actions.push({
      id: rule.id,
      severity: rule.severity,
      points: rule.points,
      affectsScore: rule.affectsScore,
      ...rule.build(ctx),
    });
  }

  // Priority order: severity first, then what is worth more of the score.
  // The rule order above is the final tie-break, and Array.prototype.sort is
  // stable in every runtime this app targets, so equal actions keep it.
  return actions.sort((a, b) => {
    const bySeverity = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (bySeverity !== 0) return bySeverity;
    return b.points - a.points;
  });
}

export function summarise(actions: AuditAction[]): AuditSummary {
  const summary: AuditSummary = {
    total: actions.length,
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    pointsAvailable: 0,
  };
  for (const action of actions) {
    summary[action.severity] += 1;
    if (action.affectsScore) summary.pointsAvailable += action.points;
  }
  return summary;
}

export function buildNotes(run: AuditRun): string[] {
  const notes: string[] = [];

  if (run.finalUrl && run.finalUrl !== run.url) {
    notes.push(`The URL redirected, so these checks are for ${run.finalUrl}.`);
  }
  if (run.truncated) {
    notes.push(
      'The page was larger than the 2 MB limit, so only the first part of the HTML was read. Tags further down the document were not seen.',
    );
  }

  return notes;
}

export function buildAuditReport(run: AuditRun): AuditReport {
  const actions = buildActions(run.tags, run.finalUrl);
  return {
    ...run,
    actions,
    summary: summarise(actions),
    notes: buildNotes(run),
  };
}
