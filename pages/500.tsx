import Head from 'next/head';
import { SITE } from '@/lib/constants';

/**
 * Last-resort error page. Next.js serves this static page (with status 500) when a server
 * render fails outside the app's error boundaries, for example when a listing page that is
 * not cached yet cannot read the database during an outage (spec 2.11). Everything else uses
 * app/error.tsx. It has no app layout or stylesheet, so its styles are inline.
 */
const colours = { obsidian: '#0b0b0c', ivory: '#f3f0e8', stone: '#6b6860', gold: '#c5a467', goldDeep: '#8a6d2f' };

const button = {
  display: 'inline-block',
  padding: '0.85rem 1.6rem',
  fontSize: '0.8rem',
  fontWeight: 600,
  letterSpacing: '0.12em',
  textTransform: 'uppercase' as const,
  textDecoration: 'none',
  border: `1px solid ${colours.obsidian}`,
};

export default function ServerErrorPage() {
  return (
    <>
      <Head>
        <title>{`Temporarily unavailable | ${SITE.name}`}</title>
        <meta name="robots" content="noindex, nofollow" />
        <style>{`body { margin: 0; background: ${colours.ivory}; }`}</style>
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
          background: colours.ivory,
          color: colours.obsidian,
          fontFamily: '"Plus Jakarta Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
        }}
      >
        <p style={{ margin: 0, fontSize: '11px', fontWeight: 600, letterSpacing: '0.18em', textTransform: 'uppercase', color: colours.goldDeep }}>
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
        <p style={{ margin: '1.25rem 0 0', maxWidth: '32rem', fontSize: '15px', lineHeight: 1.65, color: colours.stone }}>
          This page is briefly unavailable while we restore a connection. Please try again in a few minutes, or email the concierge desk.
        </p>
        <div style={{ marginTop: '2rem', display: 'flex', flexWrap: 'wrap', gap: '0.75rem', justifyContent: 'center' }}>
          <a href="" style={{ ...button, background: colours.obsidian, color: colours.gold }}>
            Try again
          </a>
          <a href={`mailto:${SITE.conciergeEmail}`} style={{ ...button, background: 'transparent', color: colours.obsidian }}>
            {SITE.conciergeEmail}
          </a>
        </div>
      </main>
    </>
  );
}
