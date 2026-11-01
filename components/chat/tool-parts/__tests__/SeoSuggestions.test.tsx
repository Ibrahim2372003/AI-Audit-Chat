import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SeoSuggestions } from '../SeoSuggestions';

const response = {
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

describe('SeoSuggestions', () => {
  const fetchMock = vi.fn();
  const writeText = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    writeText.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders current and suggested values, rationales, and copies selected suggestion text', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => response,
    });
    render(<SeoSuggestions url={response.url} />);

    fireEvent.click(screen.getByRole('button', { name: 'Generate suggestions' }));

    expect(await screen.findByText(response.title.current)).toBeInTheDocument();
    expect(screen.getByText(response.title.suggested)).toBeInTheDocument();
    expect(screen.getByText(response.title.rationale)).toBeInTheDocument();
    expect(screen.getByText(response.description.current)).toBeInTheDocument();
    expect(screen.getByText(response.description.suggested)).toBeInTheDocument();
    expect(
      screen.getByText('Suggestions only — nothing has been edited or published on your website.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Copy SEO title' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(response.title.suggested));
    expect(screen.getByRole('button', { name: 'Copied SEO title' })).toBeInTheDocument();
  });

  it('shows loading state and rejects an invalid response shape', async () => {
    let finishResponse: (value: unknown) => void = () => {};
    fetchMock.mockReturnValue(
      new Promise((resolve) => {
        finishResponse = resolve;
      }),
    );
    render(<SeoSuggestions url={response.url} />);

    fireEvent.click(screen.getByRole('button', { name: 'Generate suggestions' }));
    expect(screen.getByRole('button', { name: 'Generating…' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(/fetching the audited page/i);

    finishResponse({
      ok: true,
      json: async () => ({ url: response.url, title: null }),
    });

    expect(
      await screen.findByRole('alert', {
        name: '',
      }),
    ).toHaveTextContent('The suggestions service returned an invalid response. Please retry.');
  });

  it('shows a safe error returned by the endpoint', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Suggestions could not be validated. Please try again.' }),
    });
    render(<SeoSuggestions url={response.url} />);

    fireEvent.click(screen.getByRole('button', { name: 'Generate suggestions' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Suggestions could not be validated. Please try again.',
    );
  });

  it('sends a new request on Regenerate and replaces the displayed suggestions', async () => {
    const regeneratedResponse = {
      ...response,
      title: {
        ...response.title,
        suggested: 'A New Widget Title | Example',
        rationale: 'The regenerated title keeps the audited product topic.',
      },
      description: {
        ...response.description,
        suggested:
          'Discover a widget for daily tasks with clear product details and helpful information for choosing the right option.',
        rationale: 'The regenerated description adds useful context based on the audited metadata.',
      },
    };
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => response })
      .mockResolvedValueOnce({ ok: true, json: async () => regeneratedResponse });
    render(<SeoSuggestions url={response.url} />);

    fireEvent.click(screen.getByRole('button', { name: 'Generate suggestions' }));
    expect(await screen.findByText(response.title.suggested)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/seo-suggestions',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ url: response.url }),
      }),
    );
    expect(await screen.findByText(regeneratedResponse.title.suggested)).toBeInTheDocument();
    expect(screen.queryByText(response.title.suggested)).not.toBeInTheDocument();
    expect(screen.getByText(regeneratedResponse.description.suggested)).toBeInTheDocument();
  });

  it('renders a valid keep-current decision without treating identical values as an error', async () => {
    const keepCurrentResponse = {
      ...response,
      title: {
        ...response.title,
        suggested: response.title.current,
        rationale: 'The title is clear and descriptive at an appropriate length.',
      },
      description: {
        ...response.description,
        current:
          'Telegram Web lets you access your messages from a browser and continue conversations across your devices.',
        suggested:
          'Telegram Web lets you access your messages from a browser and continue conversations across your devices.',
        rationale: 'The description accurately explains the service and is an appropriate length.',
      },
    };
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => keepCurrentResponse,
    });
    render(<SeoSuggestions url={response.url} />);

    fireEvent.click(screen.getByRole('button', { name: 'Generate suggestions' }));

    expect(
      await screen.findAllByText(keepCurrentResponse.title.suggested),
    ).toHaveLength(2);
    expect(screen.getByText(keepCurrentResponse.title.rationale)).toBeInTheDocument();
    expect(
      screen.getAllByText(keepCurrentResponse.description.suggested),
    ).toHaveLength(2);
    expect(screen.getByText(keepCurrentResponse.description.rationale)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('suppresses repeated clicks while a regenerate request is pending', async () => {
    let resolveRegeneration: (value: unknown) => void = () => {};
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => response })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveRegeneration = resolve;
        }),
      );
    render(<SeoSuggestions url={response.url} />);

    fireEvent.click(screen.getByRole('button', { name: 'Generate suggestions' }));
    expect(await screen.findByText(response.title.suggested)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    const pendingButton = screen.getByRole('button', { name: 'Generating…' });
    expect(pendingButton).toBeDisabled();
    fireEvent.click(pendingButton);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    resolveRegeneration({ ok: true, json: async () => response });
    await screen.findByRole('button', { name: 'Regenerate' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports regeneration errors and rejects a response for a different URL', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => response })
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: 'Rate limit exceeded. Try again shortly.' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ...response, url: 'https://other.example/' }),
      });
    render(<SeoSuggestions url={response.url} />);

    fireEvent.click(screen.getByRole('button', { name: 'Generate suggestions' }));
    expect(await screen.findByText(response.title.suggested)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Rate limit exceeded. Try again shortly.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Generate suggestions' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The suggestions service returned an invalid response. Please retry.',
    );
    expect(screen.queryByText(response.title.suggested)).not.toBeInTheDocument();
  });

  it('does not display previous suggestions as success when regeneration hits a model failure', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => response })
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: 'ai_error:provider_failed' }),
      });
    render(<SeoSuggestions url={response.url} />);

    fireEvent.click(screen.getByRole('button', { name: 'Generate suggestions' }));
    expect(await screen.findByText(response.title.suggested)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Regenerate' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The AI provider returned an error while generating suggestions. Try again in a moment.',
    );
    expect(screen.queryByText(response.title.suggested)).not.toBeInTheDocument();
    expect(screen.queryByText(response.description.suggested)).not.toBeInTheDocument();
  });

  it('submits invalid URL input to the endpoint and displays its validation error', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({
        error: 'Provide a valid HTTP or HTTPS URL without embedded credentials.',
      }),
    });
    render(<SeoSuggestions url="file:///etc/passwd" />);

    fireEvent.click(screen.getByRole('button', { name: 'Generate suggestions' }));

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/seo-suggestions',
      expect.objectContaining({
        body: JSON.stringify({ url: 'file:///etc/passwd' }),
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Provide a valid HTTP or HTTPS URL without embedded credentials.',
    );
  });
});
