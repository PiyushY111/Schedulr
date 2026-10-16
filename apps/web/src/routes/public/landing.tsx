import { useQuery } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  BellRing,
  CalendarCheck2,
  Check,
  CirclePlay,
  Clock3,
  Globe2,
  Link2,
  LockKeyhole,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Video,
} from 'lucide-react';
import { Link } from 'react-router-dom';

import { BookingPreview } from '../../components/marketing/booking-preview.tsx';
import { SignupLink } from '../../components/marketing/site-chrome.tsx';
import { setupStatusQueryOptions } from '../../features/auth/api.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

const STEPS = [
  {
    icon: SlidersHorizontal,
    title: 'Make room in your day.',
    body: 'Set your hours, add a little breathing room between meetings, and connect your Google Calendar.',
  },
  {
    icon: Link2,
    title: 'One link. So many possibilities.',
    body: 'Share your personal booking link in an email, a message, or wherever the conversation starts.',
  },
  {
    icon: CalendarCheck2,
    title: 'And just like that, you’re booked.',
    body: 'They choose a time. Everyone gets an invite. You get back to the things you actually want to do.',
  },
] as const;

const QUESTIONS = [
  {
    q: 'Do the people booking me need an account?',
    a: 'No. They open your link, pick a time and enter their name and email. Only hosts have accounts.',
  },
  {
    q: 'Which calendars does it work with?',
    a: 'Google Calendar connects directly for busy times, new events and Meet links. Every booking email also includes a standard calendar invite (.ics) that Outlook, Apple Calendar and most other calendar apps can add.',
  },
  {
    q: 'Can I stop last-minute or back-to-back bookings?',
    a: 'Yes. Set how much notice you need, add breaks before and after meetings, and limit how many meetings you take in a day or a week. Your time, your rules.',
  },
  {
    q: 'Can I find a time for a group?',
    a: 'Yes. Create a group poll with a few possible times, share it with your guests, and let everyone vote. Then book the time that works best.',
  },
  {
    q: 'What happens to my data?',
    a: 'It is used only to run your scheduling. You can delete your account at any time from Settings, and your bookings and settings are deleted with it. The privacy policy has the details.',
  },
] as const;

function CalendarFeature() {
  return (
    <article className="feature-card feature-card-calendar">
      <div className="feature-card-copy">
        <span className="feature-icon">
          <CalendarCheck2 aria-hidden="true" />
        </span>
        <h3>Google Calendar sync</h3>
        <p>
          Your calendars, in conversation. Busy times stay blocked and new bookings go straight into
          your day.
        </p>
      </div>
      <div className="feature-calendar-art" aria-hidden="true">
        <div className="mini-calendar-header">
          <span>Your Thursday</span>
          <span>Oct 22</span>
        </div>
        <div className="mini-calendar-row">
          <span>09:00</span>
          <div className="mini-event mini-event-muted">
            A little focus time <LockKeyhole />
          </div>
        </div>
        <div className="mini-calendar-row">
          <span>10:00</span>
          <div className="mini-event mini-event-blue">
            <span>
              Intro with Alex
              <small>
                <Video /> Google Meet · 30 min
              </small>
            </span>
            <Check />
          </div>
        </div>
        <div className="mini-calendar-row">
          <span>11:00</span>
          <div className="mini-calendar-free">Space for what&apos;s next</div>
        </div>
        <span className="mini-sync">
          <span /> Everything in sync
        </span>
      </div>
    </article>
  );
}

function RulesFeature() {
  return (
    <article className="feature-card feature-card-rules">
      <div className="feature-card-copy">
        <span className="feature-icon">
          <SlidersHorizontal aria-hidden="true" />
        </span>
        <h3>A calendar with boundaries.</h3>
        <p>
          Short calls, deep conversations, breaks in between. Set the rules that make your day work
          for you.
        </p>
      </div>
      <div className="feature-rules-art" aria-hidden="true">
        <div>
          <span>
            <Clock3 /> A moment to reset
          </span>
          <strong>15 min buffer</strong>
        </div>
        <div>
          <span>
            <CalendarCheck2 /> A little heads-up
          </span>
          <strong>4 hours notice</strong>
        </div>
        <div>
          <span>
            <ShieldCheck /> Enough is enough
          </span>
          <strong>4 meetings / day</strong>
        </div>
      </div>
    </article>
  );
}

export function LandingRoute() {
  useDocumentTitle('Schedulr: good meetings, zero back-and-forth');
  const { data: status } = useQuery(setupStatusQueryOptions);
  const signupOpen = status?.signupOpen ?? false;

  return (
    <>
      <section className="site-container landing-hero" aria-labelledby="landing-title">
        <div className="landing-hero-copy">
          <p className="site-eyebrow">
            <span className="eyebrow-dot" /> A LITTLE LESS PLANNING. A LOT MORE DOING.
          </p>
          <h1 id="landing-title">
            Good meetings.
            <br />
            <span>
              Zero back-
              <br className="hero-line-break" />
              and-forth.
            </span>
          </h1>
          <p className="hero-description">
            Your time is for making things happen. Share your link, let people pick a time, and
            leave the scheduling to us.
          </p>
          <div className="hero-actions">
            <SignupLink signupOpen={signupOpen} />
            <a href="#how-it-works" className="site-text-link">
              <CirclePlay aria-hidden="true" /> See how it works
            </a>
          </div>
          <p className="hero-footnote">
            <Check aria-hidden="true" /> No account needed to book you.
            <span>Just a good time.</span>
          </p>
        </div>
        <BookingPreview />
      </section>

      <div className="site-container use-cases-strip">
        <p>
          FOR PEOPLE WHO
          <br />
          <strong>make things happen.</strong>
        </p>
        <div>
          <span>Independent minds</span>
          <span>Creative studios</span>
          <span>Consultants</span>
          <span>Educators</span>
          <span>Great conversationalists</span>
        </div>
      </div>

      <section
        className="site-container landing-section"
        id="features"
        aria-labelledby="features-title"
      >
        <div className="section-heading">
          <div>
            <p className="site-eyebrow">LESS ADMIN. MORE POSSIBILITY.</p>
            <h2 id="features-title">
              A little structure.
              <br />A lot more freedom.
            </h2>
          </div>
          <p>
            The thoughtful details that make scheduling feel effortless, for you and everyone you
            meet.
          </p>
        </div>
        <div className="features-grid">
          <CalendarFeature />
          <RulesFeature />
          <article className="feature-card feature-card-small">
            <span className="feature-icon">
              <BellRing aria-hidden="true" />
            </span>
            <h3>We&apos;ll do the reminding.</h3>
            <p>
              Confirmations, reminders, and follow-ups. The right email, without another thing on
              your list.
            </p>
            <span className="feature-detail">
              <span className="status-dot" /> One less thing to remember
            </span>
          </article>
          <article className="feature-card feature-card-small">
            <span className="feature-icon">
              <Users aria-hidden="true" />
            </span>
            <h3>Find your common ground.</h3>
            <p>Let the group vote on a few times. Turn “when works for everyone?” into a plan.</p>
            <div className="poll-art" aria-hidden="true">
              <span>Thu, 22 Oct</span>
              <div>
                <i />
                <i />
                <i />
              </div>
              <Check />
            </div>
          </article>
          <article className="feature-card feature-card-small">
            <span className="feature-icon">
              <Link2 aria-hidden="true" />
            </span>
            <h3>A link for every occasion.</h3>
            <p>
              Your own booking page, a private one-time link, or hand-picked times to send in an
              email.
            </p>
            <span className="feature-detail">
              One link. A warmer introduction. <ArrowUpRight aria-hidden="true" />
            </span>
          </article>
        </div>
      </section>

      <section className="how-section" id="how-it-works" aria-labelledby="how-title">
        <div className="site-container">
          <div className="section-heading">
            <div>
              <p className="site-eyebrow">FROM “LET’S TALK” TO “SEE YOU THEN”</p>
              <h2 id="how-title">How it works</h2>
            </div>
            <p>
              Three small steps.
              <br />A whole lot of time back.
            </p>
          </div>
          <ol className="steps-grid">
            {STEPS.map(({ icon: Icon, title, body }, index) => (
              <li key={title}>
                <div className="step-top">
                  <span className="step-number">0{index + 1}</span>
                  <Icon aria-hidden="true" />
                </div>
                <h3>{title}</h3>
                <p>{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="site-container invitee-section" aria-labelledby="invitees-title">
        <div className="invitee-art" aria-hidden="true">
          <div className="invitee-art-label">
            <Globe2 /> A GOOD TIME, WHEREVER YOU ARE
          </div>
          <div className="timezone-card timezone-card-one">
            <span className="city-symbol">☀</span>
            <div>
              <strong>New York</strong>
              <span>10:30 AM</span>
            </div>
            <span>EDT</span>
          </div>
          <div className="timezone-connector">
            <span />
            <Globe2 />
            <span />
          </div>
          <div className="timezone-card timezone-card-two">
            <span className="city-symbol">☾</span>
            <div>
              <strong>New Delhi</strong>
              <span>8:00 PM</span>
            </div>
            <span>IST</span>
          </div>
          <div className="timezone-caption">
            <Check /> Different time zones. Same moment.
          </div>
        </div>
        <div className="invitee-copy">
          <p className="site-eyebrow">A WARM WELCOME, BUILT IN</p>
          <h2 id="invitees-title">Easy for the people booking you</h2>
          <p>
            A great meeting starts before you say hello. Give your guests a simple, thoughtful way
            to find their way into your day.
          </p>
          <ul>
            <li>
              <Check aria-hidden="true" /> No account. Nothing to download.
            </li>
            <li>
              <Check aria-hidden="true" /> The right time, in their time zone.
            </li>
            <li>
              <Check aria-hidden="true" /> A calendar invite, ready to go.
            </li>
            <li>
              <Check aria-hidden="true" /> Easy to reschedule when life happens.
            </li>
          </ul>
        </div>
      </section>

      <section className="site-container privacy-promise" aria-labelledby="privacy-title">
        <span className="privacy-promise-icon">
          <ShieldCheck aria-hidden="true" />
        </span>
        <div>
          <h2 id="privacy-title">Your time is personal. Your data stays that way.</h2>
          <p>
            No ads. No tracking scripts. No selling your data. Just the information needed to bring
            people together.
          </p>
        </div>
        <Link to="/privacy" className="site-text-link">
          Our privacy promise <ArrowRight aria-hidden="true" />
        </Link>
      </section>

      <section className="site-container faq-section" id="questions" aria-labelledby="faq-title">
        <div className="faq-heading">
          <p className="site-eyebrow">GOOD QUESTIONS</p>
          <h2 id="faq-title">
            A few things
            <br />
            you might wonder.
          </h2>
          <p>
            Getting together should be simple.
            <br />
            So should getting answers.
          </p>
          <ArrowDown aria-hidden="true" />
        </div>
        <div className="faq-list">
          {QUESTIONS.map(({ q, a }) => (
            <details key={q}>
              <summary>
                {q}
                <Plus aria-hidden="true" />
              </summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="site-container closing-section" aria-labelledby="cta-title">
        <div className="closing-star" aria-hidden="true">
          ✳
        </div>
        <p className="site-eyebrow">MORE ROOM FOR THE GOOD STUFF</p>
        <h2 id="cta-title">
          {signupOpen ? (
            <>
              Make time.
              <br />
              <span>Make something happen.</span>
            </>
          ) : (
            'Your next conversation is waiting.'
          )}
        </h2>
        <p>
          {signupOpen
            ? 'Your next good conversation starts with a simple link.'
            : 'New sign-ups are paused right now, but you can still sign in.'}
        </p>
        <SignupLink signupOpen={signupOpen} />
        <span className="closing-note">Your calendar. Your rhythm.</span>
      </section>
    </>
  );
}
