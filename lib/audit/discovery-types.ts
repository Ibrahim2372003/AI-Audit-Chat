/**
 * The shape of a discovery result, kept free of any server-only import so the
 * browser can render a report without pulling in the fetching code (which
 * imports node:dns and node:http).
 */

/** Hard cap on pages audited per site. */
export const MAX_PAGES = 10;

export type DiscoverySource = 'sitemap' | 'sitemap-index' | 'robots-sitemap' | 'homepage-links';

/** What each source is, in the words the report shows. */
export const SOURCE_LABELS: Record<DiscoverySource, string> = {
  sitemap: 'its sitemap',
  'sitemap-index': 'its sitemap index',
  'robots-sitemap': 'a sitemap declared in robots.txt',
  'homepage-links': 'the links on its homepage',
};

export type ExclusionReason =
  | 'duplicate'
  | 'off-site'
  | 'not-a-page'
  | 'blocked-path'
  | 'invalid'
  | 'beyond-cap'
  | 'not-selected';

/** What each exclusion reason means, in the words the report shows. */
export const EXCLUSION_LABELS: Record<ExclusionReason, string> = {
  duplicate: 'the same page as one already listed',
  'off-site': 'on another domain',
  'not-a-page': 'not an HTML page (a file, an image or a feed)',
  'blocked-path': 'a path this tool skips (login, cart, search, admin)',
  invalid: 'not a valid http(s) URL',
  'beyond-cap': `past the ${MAX_PAGES}-page limit`,
  'not-selected': 'not selected for this scan',
};

export type ExcludedPage = { url: string; reason: ExclusionReason };

export type Discovery = {
  /** The site as it was asked for. */
  siteUrl: string;
  origin: string;
  /** Where the candidate list came from; null when nothing could be read. */
  source: DiscoverySource | null;
  /** All normalised, de-duplicated and ranked eligible pages (discovery input is bounded). */
  urls: string[];
  /** Every candidate that was not selected or eligible for audit, with its reason. */
  excluded: ExcludedPage[];
  /** How many exclusions there were per reason, including ones past the list cap. */
  excludedCounts: Partial<Record<ExclusionReason, number>>;
  /** How many candidate URLs were looked at before the cap. */
  considered: number;
  /** Plain-language notes about what discovery could and could not read. */
  notes: string[];
};
