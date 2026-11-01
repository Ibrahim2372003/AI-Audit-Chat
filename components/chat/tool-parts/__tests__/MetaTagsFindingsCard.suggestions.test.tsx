import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MetaTagsFindingsCard } from '../MetaTagsFindingsCard';

const findings = [
  { label: 'Title tag present', pass: false, value: null },
  { label: 'Meta description present', pass: false, value: null },
];
const tagsWith = (overrides: Record<string, string | null>) => ({
  title: null, description: null, canonical: null, robots: null, ogTitle: null, ogImage: null, twitterCard: null,
  ...overrides,
});
const ACTION = { name: 'Generate suggestions' };

describe('MetaTagsFindingsCard suggestion action', () => {
  it('replaces the action with an explanation when neither title nor description exists', () => {
    render(
      <MetaTagsFindingsCard result={{ url: 'https://example.com', score: 0, tags: tagsWith({}), findings }} />,
    );
    expect(screen.queryByRole('button', ACTION)).not.toBeInTheDocument();
    expect(screen.getByText(/no title or meta description was found/i)).toBeInTheDocument();
  });

  it('treats whitespace-only values as missing', () => {
    render(
      <MetaTagsFindingsCard
        result={{ url: 'https://example.com', score: 0, tags: tagsWith({ title: '  ', description: '' }), findings }}
      />,
    );
    expect(screen.queryByRole('button', ACTION)).not.toBeInTheDocument();
  });

  it.each([
    ['only a title', { title: 'Example Site' }],
    ['only a description', { description: 'A description of the example site.' }],
    ['both', { title: 'Example Site', description: 'A description of the example site.' }],
  ])('keeps the action when the page has %s', (_label, overrides) => {
    render(
      <MetaTagsFindingsCard
        result={{ url: 'https://example.com', score: 20, tags: tagsWith(overrides), findings }}
      />,
    );
    expect(screen.getByRole('button', ACTION)).toBeInTheDocument();
    expect(screen.queryByText(/no title or meta description was found/i)).not.toBeInTheDocument();
  });

  it('keeps the previous behaviour for results that carry no tags object', () => {
    render(<MetaTagsFindingsCard result={{ url: 'https://example.com', score: 60, findings }} />);
    expect(screen.getByRole('button', ACTION)).toBeInTheDocument();
  });

  it('shows neither the action nor the explanation when the result has no URL', () => {
    render(<MetaTagsFindingsCard result={{ score: 0, tags: tagsWith({}), findings }} />);
    expect(screen.queryByRole('button', ACTION)).not.toBeInTheDocument();
    expect(screen.queryByText(/no title or meta description was found/i)).not.toBeInTheDocument();
  });
});
