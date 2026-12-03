'use client';

/** Same value as DATA_UNAVAILABLE_DIGEST in lib/data.ts, which is server code and not imported here. */
const DATA_UNAVAILABLE_DIGEST = 'RL_DATA_UNAVAILABLE';

/**
 * Last-resort error screen, shown when the root layout itself fails. Uses inline styles because no
 * stylesheet is guaranteed: royal burgundy (#7A1230) on white, ink #0E1220, slate #5A6072.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const outage = Boolean(error?.digest?.startsWith(DATA_UNAVAILABLE_DIGEST));
  return (
    <html lang="en">
      <body style={{ margin: 0, background: '#FFFFFF', color: '#0E1220', fontFamily: 'Georgia, serif' }}>
        <main style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}>
          <p style={{ color: '#7A1230', letterSpacing: 6, fontSize: 14 }}>REQUESTLUXURY</p>
          <h1 style={{ fontWeight: 400, fontSize: 40, margin: '24px 0 12px' }}>{outage ? 'Temporarily unavailable' : 'We will be back in a moment'}</h1>
          <p style={{ color: '#5A6072', fontFamily: 'Helvetica, Arial, sans-serif', fontSize: 16, maxWidth: 460, lineHeight: 1.6 }}>
            {outage
              ? 'Our listings are briefly unavailable while we restore a connection. Please try again in a few minutes, or email the concierge desk.'
              : 'Something went wrong while loading the site. Please try again.'}
          </p>
          <button
            type="button"
            onClick={reset}
            style={{ marginTop: 28, minHeight: 48, padding: '14px 28px', background: '#7A1230', color: '#FFFFFF', border: 0, letterSpacing: 2, fontSize: 13, cursor: 'pointer' }}
          >
            {outage ? 'Try again' : 'TRY AGAIN'}
          </button>
        </main>
      </body>
    </html>
  );
}
