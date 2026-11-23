'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { SITE } from '@/lib/constants';

/** Same value as DATA_UNAVAILABLE_DIGEST in lib/data.ts, which is server code and not imported here. */
const DATA_UNAVAILABLE_DIGEST = 'RL_DATA_UNAVAILABLE';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  // The database is paused or failing: say so plainly rather than "something went wrong".
  if (error.digest?.startsWith(DATA_UNAVAILABLE_DIGEST)) {
    return (
      <main className="flex min-h-[70vh] flex-col items-center justify-center px-6 py-20 text-center">
        <p className="eyebrow">{SITE.name}</p>
        <h1 className="display mt-4 text-4xl text-obsidian md:text-6xl">Temporarily unavailable</h1>
        <p className="mt-5 max-w-lg text-[15px] leading-relaxed text-stone">
          Our listings are briefly unavailable while we restore a connection. Please try again in a few minutes, or email the concierge desk.
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <button type="button" onClick={reset} className="btn btn-dark">
            Try again
          </button>
          <a href={`mailto:${SITE.conciergeEmail}`} className="btn btn-outline">
            {SITE.conciergeEmail}
          </a>
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-[70vh] flex-col items-center justify-center px-6 py-20 text-center">
      <p className="eyebrow">Something went wrong</p>
      <h1 className="display mt-4 text-4xl text-obsidian md:text-6xl">We could not load this page</h1>
      <p className="mt-5 max-w-lg text-[15px] leading-relaxed text-stone">
        This is a problem on our side. Please try again; if it continues, email the concierge desk and quote the reference below.
      </p>
      {error.digest && <p className="mt-4 font-mono text-xs text-stone">Reference {error.digest}</p>}
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <button type="button" onClick={reset} className="btn btn-dark">
          Try again
        </button>
        <Link href="/" className="btn btn-outline">
          Go to the home page
        </Link>
      </div>
    </main>
  );
}
