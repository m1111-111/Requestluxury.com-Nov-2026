'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Heart, Menu, Search, X } from 'lucide-react';
import { usePreferences } from '@/components/providers/PreferencesProvider';
import { CURRENCIES, LANGUAGES } from '@/lib/constants';
import { CATEGORY_LINKS, SERVICE_LINKS, isActivePath as isActive } from '@/lib/navigation';
import { useSaved } from '@/lib/saved';
import { getBrowserSupabase } from '@/lib/supabase/browser';
import { isNightPath } from '@/lib/theme';
import type { CurrencyCode, LanguageCode } from '@/types';
import { Logo } from './Logo';

/**
 * Site header: a utility row (services, language, currency, saved, sign in), the centred
 * wordmark and the category row; below 1280px the categories move into a full-screen drawer.
 *
 * White and sticky; the utility row scrolls away (md:-top-11) so only the wordmark and the
 * categories stay on screen. Dark in the night theme: on /horology and /jewelry by path
 * (isNightPath), and on any page that renders data-theme="night" inside <main id="main">
 * through the CSS rule on [data-site-header] in app/globals.css.
 */
export function Header() {
  const { t, language, currency, setLanguage, setCurrency } = usePreferences();
  // Null only on the pages-router error page (pages/500.tsx), which never renders this.
  const pathname = usePathname() ?? '';
  const { ids } = useSaved();
  const [signedIn, setSignedIn] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const supabase = getBrowserSupabase();
    if (!supabase) return;
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active) setSignedIn(Boolean(data.session));
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setSignedIn(Boolean(session)));
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  // Close the drawer after navigation.
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    menuButton.current?.focus();
  }, []);

  // Drawer open: lock the page behind it, move focus in, close on Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen, closeMenu]);

  // Keep Tab and Shift+Tab inside the open drawer.
  const trapFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !drawer.current) return;
    const focusable = Array.from(
      drawer.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), select, input, [tabindex]:not([tabindex="-1"])'),
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const night = isNightPath(pathname);
  const accountHref = signedIn ? '/account' : '/sign-in';
  const accountLabel = signedIn ? t('nav.account') : t('nav.sign_in');
  const savedLabel = ids.length > 0 ? `${t('nav.saved')} (${ids.length})` : t('nav.saved');

  const utilityLink = (active: boolean) =>
    `inline-flex h-full items-center text-[11px] uppercase tracking-[0.16em] transition-colors hover:text-burgundy rtl:tracking-normal ${
      active ? 'text-burgundy' : 'text-slate'
    }`;
  const selectClass =
    'h-8 cursor-pointer appearance-none border-0 bg-transparent px-1 text-[11px] uppercase tracking-[0.14em] text-slate transition-colors hover:text-burgundy focus-visible:text-burgundy rtl:tracking-normal';

  const preferences = (idPrefix: string, selectClassName: string) => (
    <>
      <label className="sr-only" htmlFor={`${idPrefix}-language`}>
        {t('nav.language')}
      </label>
      <select
        id={`${idPrefix}-language`}
        value={language}
        onChange={(event) => setLanguage(event.target.value as LanguageCode)}
        className={selectClassName}
      >
        {LANGUAGES.map((item) => (
          <option key={item.code} value={item.code}>
            {item.label} · {item.native}
          </option>
        ))}
      </select>
      <label className="sr-only" htmlFor={`${idPrefix}-currency`}>
        {t('nav.currency')}
      </label>
      <select
        id={`${idPrefix}-currency`}
        value={currency}
        onChange={(event) => setCurrency(event.target.value as CurrencyCode)}
        className={selectClassName}
      >
        {CURRENCIES.map((item) => (
          <option key={item.code} value={item.code}>
            {item.code}
          </option>
        ))}
      </select>
    </>
  );

  return (
    <header
      data-site-header
      className={`no-print sticky top-0 z-40 border-b border-line bg-canvas text-ink md:-top-11 ${night ? 'theme-night' : ''}`}
    >
      {/* Utility row (scrolls away on wide screens; its links live in the drawer on small ones) */}
      <div className="hidden h-11 border-b border-line md:block">
        <div className="container-rl flex h-full items-center justify-between gap-6">
          <nav aria-label={t('nav.services')} className="flex h-full items-center gap-6">
            {SERVICE_LINKS.map((item) => (
              <Link key={item.href} href={item.href} className={utilityLink(isActive(pathname, item.href))}>
                {t(item.key)}
              </Link>
            ))}
          </nav>
          <div className="flex h-full items-center gap-5">
            <div className="flex items-center gap-1">{preferences('rl-header', selectClass)}</div>
            <span aria-hidden="true" className="h-3.5 w-px bg-line" />
            <Link href="/saved" aria-label={savedLabel} className={`${utilityLink(isActive(pathname, '/saved'))} gap-1.5`}>
              <Heart aria-hidden="true" className="h-3.5 w-3.5" />
              <span aria-hidden="true">{t('nav.saved')}</span>
              {ids.length > 0 && (
                <span aria-hidden="true" className="ms-0.5 bg-burgundy px-1.5 py-0.5 text-[10px] font-semibold leading-none tracking-normal text-canvas">
                  {ids.length}
                </span>
              )}
            </Link>
            <Link href={accountHref} className={utilityLink(isActive(pathname, accountHref))}>
              {accountLabel}
            </Link>
          </div>
        </div>
      </div>

      {/* Wordmark row */}
      <div className="container-rl relative flex h-16 items-center justify-center md:h-[4.5rem]">
        <div className="absolute inset-y-0 start-5 flex items-center md:start-8">
          <button
            ref={menuButton}
            type="button"
            aria-label={t('nav.menu')}
            aria-expanded={menuOpen}
            aria-controls="rl-menu-drawer"
            onClick={() => setMenuOpen(true)}
            className="-ms-2.5 flex h-11 w-11 items-center justify-center text-ink transition-colors hover:text-burgundy xl:hidden"
          >
            <Menu aria-hidden="true" className="h-6 w-6" strokeWidth={1.5} />
          </button>
        </div>
        <Logo />
        <div className="absolute inset-y-0 end-5 flex items-center md:end-8">
          <Link
            href="/search"
            aria-label={t('nav.search')}
            className="flex h-11 w-11 items-center justify-center text-ink transition-colors hover:text-burgundy"
          >
            <Search aria-hidden="true" className="h-5 w-5" strokeWidth={1.5} />
          </Link>
          <Link
            href="/saved"
            aria-label={savedLabel}
            className="relative -me-2.5 flex h-11 w-11 items-center justify-center text-ink transition-colors hover:text-burgundy md:hidden"
          >
            <Heart aria-hidden="true" className="h-5 w-5" strokeWidth={1.5} />
            {ids.length > 0 && (
              <span aria-hidden="true" className="absolute end-1 top-1.5 flex h-4 min-w-4 items-center justify-center bg-burgundy px-1 text-[10px] font-semibold text-canvas">
                {ids.length}
              </span>
            )}
          </Link>
        </div>
      </div>

      {/* Category row (wide screens) */}
      <nav aria-label={t('nav.categories')} className="hidden xl:block">
        <ul className="container-rl flex h-12 items-center justify-center gap-7">
          {CATEGORY_LINKS.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <li key={item.href} className="h-full">
                <Link
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`relative inline-flex h-full items-center whitespace-nowrap text-[11.5px] uppercase tracking-[0.16em] transition-colors hover:text-burgundy rtl:tracking-normal ${
                    active ? 'text-burgundy after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-burgundy' : 'text-ink'
                  }`}
                >
                  {t(item.key)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Full-screen drawer (below 1280px) */}
      {menuOpen && (
        <div
          ref={drawer}
          id="rl-menu-drawer"
          role="dialog"
          aria-modal="true"
          aria-label={t('nav.menu')}
          onKeyDown={trapFocus}
          className="fixed inset-0 z-50 flex animate-fade-in flex-col overflow-y-auto bg-canvas text-ink xl:hidden"
        >
          <div className="container-rl relative flex h-16 shrink-0 items-center justify-center border-b border-line">
            <div className="absolute inset-y-0 start-5 flex items-center md:start-8">
              <button
                ref={closeButton}
                type="button"
                aria-label={t('nav.close_menu')}
                onClick={closeMenu}
                className="-ms-2.5 flex h-11 w-11 items-center justify-center text-ink transition-colors hover:text-burgundy"
              >
                <X aria-hidden="true" className="h-6 w-6" strokeWidth={1.5} />
              </button>
            </div>
            <Logo compact />
          </div>

          <div className="container-rl grid flex-1 gap-10 py-8 md:grid-cols-2">
            <nav aria-label={t('nav.categories')}>
              <ul>
                {CATEGORY_LINKS.map((item) => {
                  const active = isActive(pathname, item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? 'page' : undefined}
                        className={`flex min-h-12 items-center border-b border-line text-[15px] uppercase tracking-[0.16em] font-light transition-colors hover:text-burgundy rtl:tracking-normal ${
                          active ? 'text-burgundy' : 'text-ink'
                        }`}
                      >
                        {t(item.key)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>

            <div className="space-y-10">
              <nav aria-label={t('nav.services')}>
                <ul>
                  {SERVICE_LINKS.map((item) => (
                    <li key={item.href}>
                      <Link href={item.href} className="flex min-h-11 items-center font-serif text-2xl text-ink transition-colors hover:text-burgundy">
                        {t(item.key)}
                      </Link>
                    </li>
                  ))}
                  <li>
                    <Link href="/saved" className="flex min-h-11 items-center font-serif text-2xl text-ink transition-colors hover:text-burgundy">
                      {savedLabel}
                    </Link>
                  </li>
                  <li>
                    <Link href={accountHref} className="flex min-h-11 items-center font-serif text-2xl text-ink transition-colors hover:text-burgundy">
                      {accountLabel}
                    </Link>
                  </li>
                </ul>
              </nav>

              <div>
                <p className="label">{t('nav.preferences')}</p>
                <div className="grid grid-cols-2 gap-3">{preferences('rl-drawer', 'input')}</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
