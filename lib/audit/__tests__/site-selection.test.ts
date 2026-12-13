import { describe, expect, it } from 'vitest';
import { initialSelection, summarizeSelection, toggleSelection } from '../site-selection';

describe('site page selection', () => {
  it('defaults to the first ten pages', () => {
    const urls = Array.from({ length: 14 }, (_, index) => `https://example.com/${index}`);
    expect(initialSelection(urls)).toEqual(urls.slice(0, 10));
  });

  it('allows removing pages and prevents selecting past the cap', () => {
    const selected = Array.from({ length: 10 }, (_, index) => `page-${index}`);
    expect(toggleSelection(selected, 'page-9', false)).toHaveLength(9);
    expect(toggleSelection(selected, 'page-10', true)).toEqual(selected);
    expect(toggleSelection(selected, 'page-0', true)).toEqual(selected);
  });

  it('summarizes checked and left-out pages', () => {
    expect(summarizeSelection(['a', 'b', 'c'], ['a', 'c'])).toEqual({ checked: 2, leftOut: 1 });
  });
});
