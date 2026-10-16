import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, CalendarDays, Menu, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';

import { setupStatusQueryOptions } from '../../features/auth/api.ts';
import { env } from '../../lib/env.ts';
import { ThemeToggle } from '../theme-toggle.tsx';

import './public-site.css';

export function SiteBrand() {
  return (
    <Link to="/" className="site-brand" aria-label="Schedulr home">
      <span className="site-brand-mark">
        <CalendarDays aria-hidden="true" />
      </span>
      <span>
        Schedulr<span className="site-brand-dot">.</span>
      </span>
    </Link>
  );
}

function SiteHeader() {
  const { data: status } = useQuery(setupStatusQueryOptions);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      menuTrigger.current?.focus();
    };
    document.addEventListener('keydown', dismiss);
    return () => {
      document.removeEventListener('keydown', dismiss);
    };
  }, [menuOpen]);

  return (
    <header className="site-header">
      <div className="site-container site-header-inner">
        <SiteBrand />
        <nav
          id="site-navigation"
          aria-label="Main navigation"
          className={`site-navigation${menuOpen ? ' is-open' : ''}`}
        >
          <a
            href="/#features"
            onClick={() => {
              setMenuOpen(false);
            }}
          >
            Why Schedulr
          </a>
          <a
            href="/#how-it-works"
            onClick={() => {
              setMenuOpen(false);
            }}
          >
            How it works
          </a>
          <a
            href="/#questions"
            onClick={() => {
              setMenuOpen(false);
            }}
          >
            FAQs
          </a>
          <Link
            to="/auth/login"
            className="site-mobile-login"
            onClick={() => {
              setMenuOpen(false);
            }}
          >
            Sign in
          </Link>
          {status?.signupOpen && (
            <Link
              to="/auth/signup"
              className="site-mobile-start"
              onClick={() => {
                setMenuOpen(false);
              }}
            >
              Get started <ArrowUpRight aria-hidden="true" />
            </Link>
          )}
        </nav>
        <div className="site-header-actions">
          <ThemeToggle />
          <Link to="/auth/login" className="site-login-link">
            Sign in
          </Link>
          {status?.signupOpen && (
            <Link to="/auth/signup" className="site-button site-button-small">
              Get started <ArrowUpRight aria-hidden="true" />
            </Link>
          )}
          <button
            type="button"
            ref={menuTrigger}
            className="site-menu-toggle"
            aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
            aria-expanded={menuOpen}
            aria-controls="site-navigation"
            onClick={() => {
              setMenuOpen((open) => !open);
            }}
          >
            {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
          </button>
        </div>
      </div>
      {menuOpen && (
        <button
          type="button"
          className="site-menu-dismiss"
          aria-label="Dismiss navigation"
          onClick={() => {
            setMenuOpen(false);
            menuTrigger.current?.focus();
          }}
        />
      )}
    </header>
  );
}

export function SiteFooter({ compact = false }: { compact?: boolean }) {
  return (
    <footer className={compact ? 'site-footer site-footer-compact' : 'site-footer'}>
      <div className="site-container site-footer-inner">
        {!compact && (
          <div className="site-footer-brand">
            <SiteBrand />
            <p>Make time for what matters.</p>
          </div>
        )}
        <p className="site-copyright">A little less planning. A little more living.</p>
        <nav aria-label="Legal" className="site-footer-links">
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
          {env.VITE_CONTACT_EMAIL !== undefined && (
            <a href={`mailto:${env.VITE_CONTACT_EMAIL}`}>
              Contact <ArrowUpRight aria-hidden="true" />
            </a>
          )}
        </nav>
      </div>
    </footer>
  );
}

/** Scroll only within the public experience; owner routes keep their existing behavior. */
export function PublicPageScroll() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    const target = hash
      ? document.getElementById(hash.slice(1))
      : document.getElementById('public-page-top');
    target?.scrollIntoView({ block: 'start' });
  }, [pathname, hash]);
  return null;
}

export function MarketingLayout() {
  return (
    <div className="public-site" id="public-page-top">
      <PublicPageScroll />
      <SiteHeader />
      <main id="main">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
}

export function SignupLink({
  signupOpen,
  children = 'Create an account',
}: {
  signupOpen: boolean;
  children?: ReactNode;
}) {
  return (
    <Link to={signupOpen ? '/auth/signup' : '/auth/login'} className="site-button">
      {signupOpen ? children : 'Sign in'} <ArrowRight aria-hidden="true" />
    </Link>
  );
}
