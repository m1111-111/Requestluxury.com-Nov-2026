import type { ReactNode } from 'react';
import { Footer } from '@/components/layout/Footer';
import { Header } from '@/components/layout/Header';

export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:bg-burgundy focus:px-4 focus:py-3 focus:text-white"
      >
        Skip to content
      </a>
      <Header />
      {/* id="main" is also the anchor for the night theme: a page that renders data-theme="night"
          inside it turns the header dark (app/globals.css, lib/theme.ts). */}
      <main id="main">{children}</main>
      <Footer />
    </>
  );
}
