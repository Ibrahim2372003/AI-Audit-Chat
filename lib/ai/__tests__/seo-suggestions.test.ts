import { describe, expect, it, vi } from 'vitest';
import { resolveModel } from '../model';
import {
  createSeoSuggestions,
  InsufficientPageDataError,
  InvalidSeoSuggestionOutputError,
  parseSeoSuggestionRequest,
  SeoSuggestionConfigurationError,
  UnsafeSeoSuggestionOutputError,
} from '../seo-suggestions';
import type { SeoSuggestionContentSchema } from '../seo-suggestion-schema';
import type { runFetchMetaTags } from '../tools/fetch-meta-tags';

type Audit = Awaited<ReturnType<typeof runFetchMetaTags>>;

const audit: Audit = {
  url: 'https://example.com/products/widget?campaign=private',
  finalUrl: 'https://example.com/products/widget',
  fetchedAt: '2026-10-25T00:00:00.000Z',
  truncated: false,
  tags: {
    title: 'Widget | Example',
    description: 'A useful widget for everyday tasks.',
    canonical: 'https://example.com/products/widget',
    robots: null,
    ogTitle: null,
    ogImage: null,
    twitterCard: null,
  },
  score: 55,
  findings: [
    { label: 'Title tag present', pass: true, value: 'Widget | Example' },
    { label: 'Meta description present', pass: true, value: 'A useful widget for everyday tasks.' },
    { label: 'Open Graph title present', pass: false, value: null },
  ],
};

const content: typeof SeoSuggestionContentSchema._output = {
  title: {
    suggested: 'Widget for Everyday Tasks | Example',
    rationale: 'The audited title is brief and can be clearer while keeping its existing topic.',
  },
  description: {
    suggested:
      'Explore a useful widget for everyday tasks. See the product details and find the right fit for your needs.',
    rationale: 'The current description is short; this adds context without asserting new product claims.',
  },
};

function readyModel() {
  return resolveModel({
    AI_PROVIDER: 'google',
    GOOGLE_GENERATIVE_AI_API_KEY: 'test-key',
    GEMINI_MODEL: 'test-model',
  });
}

describe('createSeoSuggestions', () => {
  it('returns validated suggestions and takes current values only from the audit', async () => {
    const result = await createSeoSuggestions(audit.url, {
      resolveModel: readyModel,
      fetchAudit: async () => audit,
      generate: async () => content,
    });

    expect(result.url).toBe(audit.url);
    expect(result.title).toEqual({
      current: audit.tags.title,
      ...content.title,
    });
    expect(result.description.current).toBe(audit.tags.description);
  });

  it('preserves a valid model decision to keep both current values', async () => {
    const suitableTitle = 'Telegram Web | Fast Messaging';
    const suitableDescription =
      'Telegram Web lets you access your messages from a browser and continue conversations across your devices.';
    const suitableAudit: Audit = {
      ...audit,
      tags: {
        ...audit.tags,
        title: suitableTitle,
        description: suitableDescription,
      },
    };
    const keepCurrent: typeof content = {
      title: {
        suggested: suitableTitle,
        rationale: 'The title is clear, descriptive, and within the recommended length.',
      },
      description: {
        suggested: suitableDescription,
        rationale: 'The description accurately explains the service and is an appropriate length.',
      },
    };

    const result = await createSeoSuggestions(audit.url, {
      resolveModel: readyModel,
      fetchAudit: async () => suitableAudit,
      generate: async () => keepCurrent,
    });

    expect(result.title.current).toBe(suitableTitle);
    expect(result.title.suggested).toBe(suitableTitle);
    expect(result.title.rationale).toBe(keepCurrent.title.rationale);
    expect(result.description.current).toBe(suitableDescription);
    expect(result.description.suggested).toBe(suitableDescription);
    expect(result.description.rationale).toBe(keepCurrent.description.rationale);
  });

  it('rejects malformed structured model output', async () => {
    await expect(
      createSeoSuggestions(audit.url, {
        resolveModel: readyModel,
        fetchAudit: async () => audit,
        generate: async () => ({ title: 'not an object', description: null }),
      }),
    ).rejects.toBeInstanceOf(InvalidSeoSuggestionOutputError);
  });

  it('handles a missing title as a null current value and includes actual findings', async () => {
    const missingTitle: Audit = {
      ...audit,
      tags: { ...audit.tags, title: null },
      findings: [
        { label: 'Title tag present', pass: false, value: null },
        { label: 'Meta description present', pass: true, value: 'A useful widget for everyday tasks.' },
      ],
      score: 35,
    };
    const generate = vi.fn(async (_model, receivedAudit) => {
      expect(receivedAudit.tags.title).toBeNull();
      expect(receivedAudit.findings).toEqual(missingTitle.findings);
      return content;
    });

    const result = await createSeoSuggestions(audit.url, {
      resolveModel: readyModel,
      fetchAudit: async () => missingTitle,
      generate,
    });

    expect(result.title.current).toBeNull();
    expect(result.description.current).toBe('A useful widget for everyday tasks.');
  });

  it('handles a missing description as a null current value', async () => {
    const missingDescription: Audit = { ...audit, tags: { ...audit.tags, description: null } };
    const result = await createSeoSuggestions(audit.url, {
      resolveModel: readyModel,
      fetchAudit: async () => missingDescription,
      generate: async () => content,
    });
    expect(result.title.current).toBe('Widget | Example');
    expect(result.description.current).toBeNull();
  });

  it('rejects invalid URL input before attempting a fetch', () => {
    expect(parseSeoSuggestionRequest({ url: 'file:///etc/passwd' })).toBeNull();
    expect(parseSeoSuggestionRequest({ url: 'https://user:pass@example.com' })).toBeNull();
    expect(parseSeoSuggestionRequest({ url: `https://example.com/${'x'.repeat(2048)}` })).toBeNull();
    expect(parseSeoSuggestionRequest({ url: 'https://example.com', extra: 'ignored?' })).toBeNull();
    expect(parseSeoSuggestionRequest({ url: 'https://example.com' })).toEqual({
      url: 'https://example.com',
    });
  });

  it('reports model configuration errors without fetching the page', async () => {
    const fetchAudit = vi.fn();

    await expect(
      createSeoSuggestions(audit.url, {
        resolveModel: () => ({
          status: 'misconfigured',
          detail: 'GEMINI_MODEL is not set',
        }),
        fetchAudit,
      }),
    ).rejects.toBeInstanceOf(SeoSuggestionConfigurationError);
    expect(fetchAudit).not.toHaveBeenCalled();
  });

  it('propagates provider failures for the route to redact and report', async () => {
    const providerError = new Error('provider unavailable');

    await expect(
      createSeoSuggestions(audit.url, {
        resolveModel: readyModel,
        fetchAudit: async () => audit,
        generate: async () => {
          throw providerError;
        },
      }),
    ).rejects.toBe(providerError);
  });
});

describe('createSeoSuggestions: no page data to ground on', () => {
  const noMetadata: Audit = {
    ...audit,
    tags: { ...audit.tags, title: null, description: null },
    findings: [
      { label: 'Title tag present', pass: false, value: null },
      { label: 'Meta description present', pass: false, value: null },
    ],
    score: 0,
  };

  it('refuses when both title and description are absent, without calling the model', async () => {
    const generate = vi.fn(async () => content);
    await expect(
      createSeoSuggestions(audit.url, {
        resolveModel: readyModel,
        fetchAudit: async () => noMetadata,
        generate,
      }),
    ).rejects.toBeInstanceOf(InsufficientPageDataError);
    expect(generate).not.toHaveBeenCalled();
  });

  it('treats whitespace-only title and description as absent', async () => {
    const generate = vi.fn(async () => content);
    await expect(
      createSeoSuggestions(audit.url, {
        resolveModel: readyModel,
        fetchAudit: async () => ({ ...noMetadata, tags: { ...noMetadata.tags, title: '  ', description: '\n' } }),
        generate,
      }),
    ).rejects.toBeInstanceOf(InsufficientPageDataError);
    expect(generate).not.toHaveBeenCalled();
  });

  it('still refuses a missing-data page before checking anything the model could return', async () => {
    const fetchAudit = vi.fn(async () => noMetadata);
    await expect(
      createSeoSuggestions(audit.url, { resolveModel: readyModel, fetchAudit, generate: async () => 'garbage' }),
    ).rejects.toBeInstanceOf(InsufficientPageDataError);
    expect(fetchAudit).toHaveBeenCalledTimes(1);
  });
});

describe('createSeoSuggestions: unsafe model output', () => {
  const run = (generated: unknown) =>
    createSeoSuggestions(audit.url, {
      resolveModel: readyModel,
      fetchAudit: async () => audit,
      generate: async () => generated,
    });
  const withTitle = (suggested: string, rationale = content.title.rationale) => ({
    ...content,
    title: { suggested, rationale },
  });

  it('rejects well-formed but unsafe suggestions with a distinct, typed error', async () => {
    const cases: [string, unknown, string][] = [
      ['html', withTitle('<b>Widget</b> for Everyday Tasks'), 'html'],
      ['url', withTitle('Widgets at https://evil.test | Example'), 'url'],
      ['applied claim', withTitle('Widget for Everyday Tasks | Example', 'I have updated your title on the live site.'), 'applied_claim'],
      ['keyword stuffing', withTitle('Cheap Widget Cheap Widgets Buy Cheap Widget Online Cheap'), 'keyword_stuffing'],
    ];
    for (const [, generated, reason] of cases) {
      const error = await run(generated).catch((e) => e);
      expect(error).toBeInstanceOf(UnsafeSeoSuggestionOutputError);
      expect(error.reason).toBe(reason);
    }
  });

  it('keeps a shape failure distinct from a safety failure', async () => {
    await expect(run({ title: 'nope' })).rejects.toBeInstanceOf(InvalidSeoSuggestionOutputError);
  });

  it('accepts a valid keep-current suggestion even when the current text would trip a rule', async () => {
    const stuffy: Audit = { ...audit, tags: { ...audit.tags, title: 'Pizza Pizza Pizza Express' } };
    const result = await createSeoSuggestions(audit.url, {
      resolveModel: readyModel,
      fetchAudit: async () => stuffy,
      generate: async () => withTitle('Pizza Pizza Pizza Express', 'The title is already clear and distinctive.'),
    });
    expect(result.title.suggested).toBe(result.title.current);
  });

  it('still accepts the normal fixture', async () => {
    const result = await run(content);
    expect(result.title.suggested).toBe(content.title.suggested);
  });
});
