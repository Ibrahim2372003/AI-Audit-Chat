import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUGGESTION_ERROR_COPY } from '@/lib/ai/seo-suggestion-copy';
import { SeoSuggestions } from '../SeoSuggestions';

const base = {
  url: 'https://example.com/products/widget',
  title: {
    current: 'Widget | Example',
    suggested: 'Widget for Everyday Tasks | Example',
    rationale: 'The audited title is brief and can be clearer while keeping its existing topic.',
  },
  description: {
    current: 'A useful widget for everyday tasks.',
    suggested:
      'Explore a useful widget for everyday tasks. See the product details and find the right fit for your needs.',
    rationale: 'The current description is short; this adds context without asserting new product claims.',
  },
};
const NOTE = 'No change suggested for this field.';

describe('SeoSuggestions quality behaviour', () => {
  const fetchMock = vi.fn();
  const writeText = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    writeText.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function generate(body: unknown, ok = true) {
    fetchMock.mockResolvedValue({ ok, json: async () => body });
    render(<SeoSuggestions url={base.url} />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate suggestions' }));
  }

  it('does not label changed suggestions as unchanged', async () => {
    await generate(base);
    expect(await screen.findByText(base.title.suggested)).toBeInTheDocument();
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });

  it('labels only the field whose suggestion equals the current text', async () => {
    await generate({
      ...base,
      title: { ...base.title, suggested: base.title.current, rationale: 'The title is clear at a good length.' },
    });
    expect(await screen.findByText('The title is clear at a good length.')).toBeInTheDocument();
    expect(screen.getAllByText(NOTE)).toHaveLength(1);
  });

  it('labels both fields when nothing needs to change, without raising an error', async () => {
    await generate({
      ...base,
      title: { ...base.title, suggested: base.title.current },
      // the suggestion must satisfy the response schema (>= 50 chars), so the "current"
      // text it equals has to be that long too
      description: { ...base.description, current: base.description.suggested },
    });
    expect(await screen.findAllByText(NOTE)).toHaveLength(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not call a missing current value "unchanged"', async () => {
    await generate({ ...base, title: { ...base.title, current: null } });
    expect(await screen.findByText('Not found')).toBeInTheDocument();
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });

  it('keeps the SEO acronym in the copy buttons and still copies the suggestion', async () => {
    await generate(base);
    const copyTitle = await screen.findByRole('button', { name: 'Copy SEO title' });
    expect(screen.queryByRole('button', { name: 'Copy seo title' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy meta description' })).toBeInTheDocument();
    fireEvent.click(copyTitle);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(base.title.suggested));
    expect(screen.getByRole('button', { name: 'Copied SEO title' })).toBeInTheDocument();
  });

  it.each(Object.keys(SUGGESTION_ERROR_COPY))(
    'shows panel-specific wording for the provider error %s',
    async (code) => {
      await generate({ error: `ai_error:${code}` }, false);
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(SUGGESTION_ERROR_COPY[code as keyof typeof SUGGESTION_ERROR_COPY]);
      expect(alert).not.toHaveTextContent(/message failed to send/i);
      expect(alert).not.toHaveTextContent('ai_error:');
    },
  );

  it('shows the server\u2019s insufficient-data message verbatim', async () => {
    const message =
      'No title or meta description was found on this page, so there is nothing to base suggestions on. ' +
      'Write a first draft yourself, then generate suggestions to refine it.';
    await generate({ error: message }, false);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('shows the safety-check message verbatim', async () => {
    const message = "The generated suggestion didn't pass safety checks. Please try again.";
    await generate({ error: message }, false);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });
});
