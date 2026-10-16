import { ArrowLeft, CalendarCheck2, Check, ShieldCheck } from 'lucide-react';
import { Link, Outlet, useLocation } from 'react-router-dom';

import {
  PublicPageScroll,
  SiteBrand,
  SiteFooter,
} from '../../components/marketing/site-chrome.tsx';
import { ThemeToggle } from '../../components/theme-toggle.tsx';

export function AuthLayout() {
  const { pathname } = useLocation();
  const signup = pathname === '/auth/signup';
  const login = pathname === '/auth/login';

  return (
    <div className="public-site auth-site" id="public-page-top">
      <PublicPageScroll />
      <header className="auth-header">
        <SiteBrand />
        <div className="auth-header-actions">
          <Link to="/">
            <ArrowLeft aria-hidden="true" /> Back to home
          </Link>
          <ThemeToggle />
        </div>
      </header>
      <main id="main" className="auth-main">
        <aside className="auth-story" aria-label="A little less planning">
          <p className="site-eyebrow">
            <span className="eyebrow-dot" /> MAKE TIME FOR THE GOOD STUFF
          </p>
          <h2>
            {signup ? (
              <>
                Your time.
                <br />
                Your rhythm.
                <br />
                <span>Your next chapter.</span>
              </>
            ) : (
              <>
                Less coordinating.
                <br />
                <span>More connecting.</span>
              </>
            )}
          </h2>
          <p className="auth-story-description">
            {signup
              ? 'A simple link. A welcoming booking page. A little more space for the work and people you love.'
              : 'Good conversations shouldn’t start with a dozen emails. Make a little room, share your link, and let the good things happen.'}
          </p>
          <div className="auth-story-art" aria-hidden="true">
            <div className="auth-story-orbit" />
            <div className="auth-meeting-card">
              <div className="auth-meeting-top">
                <CalendarCheck2 />
                <span>THURSDAY, OCT 22</span>
                <span>Confirmed</span>
              </div>
              <h3>A fresh perspective.</h3>
              <p>10:30 – 11:00 AM · Google Meet</p>
              <div className="auth-meeting-people">
                <div className="auth-avatar-stack">
                  <span>AL</span>
                  <span>JD</span>
                </div>
                <span>You, a good idea, and a little time.</span>
              </div>
            </div>
            <div className="auth-meeting-note">
              <span>
                <Check />
              </span>
              That&apos;s one less “does Tuesday work?”
            </div>
          </div>
          <p className="auth-story-foot">
            <ShieldCheck aria-hidden="true" /> Your time is personal. Your data stays that way.
          </p>
        </aside>
        <div className="auth-form-panel">
          <div className="auth-form-wrap">
            <p className="site-eyebrow auth-form-eyebrow">
              {signup
                ? 'A LITTLE SPACE FOR POSSIBILITY'
                : login
                  ? 'YOUR NEXT GOOD CONVERSATION STARTS HERE'
                  : 'LET’S GET YOU BACK ON TRACK'}
            </p>
            <Outlet />
          </div>
        </div>
      </main>
      <SiteFooter compact />
    </div>
  );
}
