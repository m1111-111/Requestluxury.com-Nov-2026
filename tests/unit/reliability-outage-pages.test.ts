import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Problem 15: what a visitor sees when the database does not answer (spec 2.11).
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: unknown }) => createElement('a', { href }, children as never) }));

const { default: ErrorPage } = await import('@/app/error');
const { default: ServerErrorPage } = await import('@/pages/500');

function renderError(digest?: string): string {
  const error = Object.assign(new Error('boom'), digest ? { digest } : {});
  return renderToStaticMarkup(createElement(ErrorPage, { error, reset: () => {} }));
}

describe('app/error.tsx', () => {
  it('shows the outage page with Try again and the concierge email for a data outage', () => {
    const html = renderError('RL_DATA_UNAVAILABLE');
    expect(html).toContain('Temporarily unavailable');
    expect(html).toContain('Our listings are briefly unavailable while we restore a connection.');
    expect(html).toContain('Try again');
    expect(html).toContain('mailto:concierge@requestluxury.com');
    expect(html).not.toContain('Something went wrong');
  });

  it('keeps the general error page, with its reference, for any other failure', () => {
    const html = renderError('12345');
    expect(html).toContain('Something went wrong');
    expect(html).toContain('Reference 12345');
    expect(html).not.toContain('Temporarily unavailable');
  });
});

describe('pages/500.tsx (a server render that fails outside the error boundaries)', () => {
  it('is the branded outage page, with no site internals', () => {
    const html = renderToStaticMarkup(createElement(ServerErrorPage));
    expect(html).toContain('Temporarily unavailable');
    expect(html).toContain('RequestLuxury');
    expect(html).toContain('mailto:concierge@requestluxury.com');
    expect(html).not.toMatch(/digest|stack|supabase/i);
  });
});
