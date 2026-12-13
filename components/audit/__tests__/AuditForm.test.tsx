import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AuditForm, isValidHttpUrl, normaliseUrl } from '../AuditForm';

describe('normaliseUrl', () => {
  it('adds https:// to a bare domain', () => {
    expect(normaliseUrl('example.com')).toBe('https://example.com');
    expect(normaliseUrl('  example.com/pricing?ref=1  ')).toBe('https://example.com/pricing?ref=1');
  });

  it('leaves a URL that already has a scheme alone', () => {
    expect(normaliseUrl('http://example.com')).toBe('http://example.com');
    expect(normaliseUrl('https://example.com/a/b')).toBe('https://example.com/a/b');
  });

  it('does not invent a scheme for something that is not a domain', () => {
    expect(normaliseUrl('not a url')).toBe('not a url');
    expect(normaliseUrl('   ')).toBe('');
  });
});

describe('isValidHttpUrl', () => {
  it('accepts http and https only', () => {
    expect(isValidHttpUrl('https://example.com')).toBe(true);
    expect(isValidHttpUrl('http://example.com')).toBe(true);
    expect(isValidHttpUrl('file:///etc/passwd')).toBe(false);
    expect(isValidHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isValidHttpUrl('not a url')).toBe(false);
  });
});

describe('AuditForm', () => {
  it('shows an error and submits nothing when the field is empty', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<AuditForm onSubmit={onSubmit} />);

    await user.click(screen.getByRole('button', { name: /audit page/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/enter a page url/i);
    expect(screen.getByLabelText(/page url/i)).toHaveAttribute('aria-invalid', 'true');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows an error and submits nothing for something that is not a URL', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<AuditForm onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/page url/i), 'not a url');
    await user.click(screen.getByRole('button', { name: /audit page/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/does not look like a url/i);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits a bare domain as https', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<AuditForm onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/page url/i), 'example.com');
    await user.click(screen.getByRole('button', { name: /audit page/i }));

    expect(onSubmit).toHaveBeenCalledWith('https://example.com');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('clears the error once a valid URL is submitted', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<AuditForm onSubmit={onSubmit} />);

    await user.click(screen.getByRole('button', { name: /audit page/i }));
    expect(screen.getByRole('alert')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/page url/i), 'https://example.com');
    await user.click(screen.getByRole('button', { name: /audit page/i }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onSubmit).toHaveBeenCalledWith('https://example.com');
  });

  it('disables the field and the button while an audit is running', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<AuditForm onSubmit={onSubmit} busy initialUrl="https://example.com" />);

    const button = screen.getByRole('button', { name: /auditing/i });
    expect(button).toBeDisabled();
    expect(screen.getByLabelText(/page url/i)).toBeDisabled();

    await user.click(button);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('keeps the hint associated with the field when there is no error', () => {
    render(<AuditForm onSubmit={() => {}} />);
    const input = screen.getByLabelText(/page url/i);
    expect(input).toHaveAttribute('aria-describedby', 'audit-url-hint');
    expect(screen.getByText(/public pages only/i)).toBeInTheDocument();
  });
});
