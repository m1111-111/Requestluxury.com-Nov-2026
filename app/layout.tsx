import type { Metadata, Viewport } from 'next';
import { Cormorant_Garamond, Plus_Jakarta_Sans } from 'next/font/google';
import type { ReactNode } from 'react';
import { PreferencesProvider } from '@/components/providers/PreferencesProvider';
import { SITE } from '@/lib/constants';
import { getRates } from '@/lib/fx';
import { BLOCKED_ROBOTS, isIndexingAllowed } from '@/lib/seo';
import './globals.css';

const cormorant = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600'],
  style: ['normal', 'italic'],
  variable: '--font-cormorant',
  display: 'swap',
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-jakarta',
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: {
    default: 'RequestLuxury — Global Luxury Marketplace & Private Auctions',
    template: '%s · RequestLuxury',
  },
  description: SITE.description,
  applicationName: SITE.name,
  openGraph: {
    type: 'website',
    siteName: SITE.name,
    title: 'RequestLuxury — Global Luxury Marketplace & Private Auctions',
    description: SITE.description,
    url: SITE.url,
    locale: 'en_GB',
  },
  twitter: { card: 'summary_large_image' },
  formatDetection: { telephone: false },
  // Search engines stay out until NEXT_PUBLIC_ALLOW_INDEXING is exactly 'true' (lib/seo.ts).
  ...(isIndexingAllowed() ? {} : { robots: BLOCKED_ROBOTS }),
};

export const viewport: Viewport = {
  themeColor: '#FFFFFF',
  width: 'device-width',
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { rates } = await getRates();
  return (
    <html lang="en" className={`${cormorant.variable} ${jakarta.variable}`}>
      <body>
        <PreferencesProvider rates={rates}>{children}</PreferencesProvider>
      </body>
    </html>
  );
}
