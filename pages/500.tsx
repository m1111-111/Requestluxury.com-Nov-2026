import Head from 'next/head';
import { SITE } from '@/lib/constants';

/**
 * Last-resort error page. Next.js serves this static page (with status 500) when a server
 * render fails outside the app's error boundaries, for example when a listing page that is
 * not cached yet cannot read the database during an outage (spec 2.11). Everything else uses
 * app/error.tsx. It has no app layout or stylesheet, so its styles are inline.
 */
// Royal burgundy on white (app/globals.css tokens: ink, white, slate, burgundy).
const colours = { ink: '#0e1220', white: '#ffffff', slate: '#5a6072', burgundy: '#7a1230' };

const button = {
  display: 'inline-block',
  padding: '0.85rem 1.6rem',
  fontSize: '0.8rem',
  fontWeight: 600,
  letterSpacing: '0.12em',
  textTransform: 'uppercase' as const,
  textDecoration: 'none',
  minHeight: '3rem',
  boxSizing: 'border-box' as const,
  border: `1px solid ${colours.ink}`,
};

export default function ServerErrorPage() {
  return (
    <>
      <Head>
        <title>{`Temporarily unavailable | ${SITE.name}`}</title>
        <meta name="robots" content="noindex, nofollow" />
        <style>{`body { margin: 0; background: ${colours.white}; }`}</style>
      </Head>
      <main
        style={{
          minHeight: '100vh',
          margin: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '5rem 1.5rem',
          textAlign: 'center',
          background: colours.white,
          color: colours.ink,
          fontFamily: '"Plus Jakarta Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
        }}
      >
        <p style={{ margin: 0, fontSize: '11px', fontWeight: 600, letterSpacing: '0.18em', textTransform: 'uppercase', color: colours.burgundy }}>
          {SITE.name}
        </p>
        <h1
          style={{
            margin: '1rem 0 0',
            fontFamily: '"Cormorant Garamond", Georgia, "Times New Roman", serif',
            fontWeight: 500,
            fontSize: 'clamp(2.25rem, 6vw, 3.75rem)',
            lineHeight: 1.05,
          }}
        >
          Temporarily unavailable
        </h1>
        <p style={{ margin: '1.25rem 0 0', maxWidth: '32rem', fontSize: '15px', lineHeight: 1.65, color: colours.slate }}>
          This page is briefly unavailable while we restore a connection. Please try again in a few minutes, or email the concierge desk.
        </p>
        <div style={{ marginTop: '2rem', display: 'flex', flexWrap: 'wrap', gap: '0.75rem', justifyContent: 'center' }}>
          <a href="" style={{ ...button, background: colours.burgundy, border: `1px solid ${colours.burgundy}`, color: colours.white }}>
            Try again
          </a>
          <a href={`mailto:${SITE.conciergeEmail}`} style={{ ...button, background: 'transparent', color: colours.ink }}>
            {SITE.conciergeEmail}
          </a>
        </div>
      </main>
    </>
  );
}
