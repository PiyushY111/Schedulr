import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Clock3,
  FileText,
  HeartHandshake,
  ShieldCheck,
} from 'lucide-react';
import type * as React from 'react';
import { Link } from 'react-router-dom';

import { env } from '../../lib/env.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

/** Plain-language legal pages for hosts (account holders) and invitees (people who book). */
const LAST_UPDATED = '17 October 2026';
const MIN_AGE = 16;
const OPERATOR = env.VITE_OPERATOR_NAME ?? 'the operator of Schedulr';
/** ` (Name)` when the operator is named, so sentences read well either way. */
const OPERATOR_NAMED = env.VITE_OPERATOR_NAME === undefined ? '' : ` (${env.VITE_OPERATOR_NAME})`;
const GOOGLE_POLICY_URL = 'https://developers.google.com/terms/api-services-user-data-policy';
const GOOGLE_PERMISSIONS_URL = 'https://myaccount.google.com/permissions';

const linkClass = 'font-medium text-primary underline underline-offset-4';

function Contact() {
  const email = env.VITE_CONTACT_EMAIL;
  if (email === undefined) return <>the operator of this site</>;
  return (
    <a href={`mailto:${email}`} className={linkClass}>
      {email}
    </a>
  );
}

function External({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} className={linkClass} rel="noopener noreferrer" target="_blank">
      {children}
    </a>
  );
}

interface SectionInfo {
  id: string;
  title: string;
}

interface LegalPageProps {
  title: string;
  summary: React.ReactNode;
  sections: readonly SectionInfo[];
  children: React.ReactNode;
}

function LegalPage({ title, summary, sections, children }: LegalPageProps) {
  useDocumentTitle(title);
  const privacy = title === 'Privacy policy';
  const Icon = privacy ? ShieldCheck : FileText;
  return (
    <div className="site-container">
      <header className="legal-hero">
        <Link to="/" className="legal-breadcrumb">
          <ArrowLeft aria-hidden="true" /> Back to the good stuff
        </Link>
        <p className="site-eyebrow">A LITTLE CLARITY GOES A LONG WAY</p>
        <h1>{title}</h1>
        <p className="legal-subtitle">
          {privacy
            ? 'Your time is personal. So is your information. Here’s how we look after it, in plain language.'
            : 'Good things work better with a little understanding. Here’s what to expect when you use Schedulr.'}
        </p>
        <p className="legal-meta">
          <Clock3 aria-hidden="true" /> Last updated {LAST_UPDATED}
          <span aria-hidden="true">·</span>Written for real people
        </p>
        <span className="legal-hero-symbol" aria-hidden="true">
          <Icon />
        </span>
      </header>
      <div className="legal-layout">
        <aside className="legal-sidebar">
          <nav aria-label="Policies" className="legal-tabs">
            <Link to="/privacy" aria-current={privacy ? 'page' : undefined}>
              Privacy policy
            </Link>
            <Link to="/terms" aria-current={privacy ? undefined : 'page'}>
              Terms of use
            </Link>
          </nav>
          <nav aria-label="On this page" className="legal-toc">
            <h2>On this page</h2>
            <ol>
              {sections.map((section, index) => (
                <li key={section.id}>
                  <a href={`#${section.id}`}>
                    <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                    {section.title}
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <div className="legal-help">
            <HeartHandshake aria-hidden="true" />
            <h3>Something on your mind?</h3>
            <p>
              For questions about this {privacy ? 'policy' : 'agreement'}, contact <Contact />.
            </p>
          </div>
        </aside>
        <article className="legal-article" aria-label={title}>
          <div className="legal-summary">
            <div className="legal-summary-label">
              <Icon aria-hidden="true" /> THE SHORT VERSION
            </div>
            {summary}
          </div>
          {children}
          <div className="legal-bottom">
            <a href="#public-page-top" className="site-text-link">
              Back to top <ArrowUp aria-hidden="true" />
            </a>
            <Link to={privacy ? '/terms' : '/privacy'} className="site-text-link">
              {privacy ? 'Read the terms' : 'Read our privacy policy'}
              <ArrowRight aria-hidden="true" />
            </Link>
          </div>
        </article>
      </div>
    </div>
  );
}

function Section({ info, children }: { info: SectionInfo; children: React.ReactNode }) {
  return (
    <section id={info.id} aria-labelledby={`${info.id}-title`} className="legal-section">
      <h2 id={`${info.id}-title`}>{info.title}</h2>
      {children}
    </section>
  );
}

const List = ({ children }: { children: React.ReactNode }) => (
  <ul className="list-disc space-y-1.5 pl-5">{children}</ul>
);

const PRIVACY = {
  who: { id: 'who', title: 'Who we are' },
  collect: { id: 'collect', title: 'What we collect' },
  use: { id: 'use', title: 'How we use it, and why' },
  google: { id: 'google', title: 'Google user data' },
  cookies: { id: 'cookies', title: 'Cookies and local storage' },
  sharing: { id: 'sharing', title: 'Who we share it with' },
  retention: { id: 'retention', title: 'How long we keep it' },
  security: { id: 'security', title: 'How we protect it' },
  rights: { id: 'rights', title: 'Your rights' },
  children: { id: 'children', title: 'Children' },
  changes: { id: 'changes', title: 'Changes and contact' },
} as const;

/** `/privacy` */
export function PrivacyRoute() {
  const s = PRIVACY;
  return (
    <LegalPage
      title="Privacy policy"
      sections={Object.values(s)}
      summary={
        <p>
          In short: we collect only what is needed to schedule meetings and keep the service safe.
          We do not sell your data, show ads or use tracking scripts, and you can delete your
          account whenever you like.
        </p>
      }
    >
      <Section info={s.who}>
        <p>
          Schedulr is an online scheduling service. &quot;We&quot; means its operator
          {OPERATOR_NAMED}. It is used by two kinds of people:
        </p>
        <List>
          <li>
            <strong>Hosts</strong> create an account, set when they are free and share a booking
            page.
          </li>
          <li>
            <strong>Invitees</strong> use a host&apos;s link to book, reschedule or cancel a
            meeting, or to vote on a poll. They don&apos;t need an account.
          </li>
        </List>
        <p>
          We are responsible for the account data of hosts and for running the service. A host
          decides what to ask the people who book them and is responsible for how they use those
          answers. We process invitee data on the host&apos;s behalf.
        </p>
      </Section>

      <Section info={s.collect}>
        <List>
          <li>
            <strong>Your account:</strong> name, email address, username, time zone, language and
            time-format preferences, an optional profile photo and bio, and your password (stored
            only as a secure hash) or your Google sign-in.
          </li>
          <li>
            <strong>Your schedule:</strong> your meeting types, working hours, days off, scheduling
            rules, and the wording you choose for emails.
          </li>
          <li>
            <strong>Bookings:</strong> the invitee&apos;s name, email address, time zone, any guests
            they add, their answers to the host&apos;s questions, and the meeting time.
          </li>
          <li>
            <strong>Polls and feedback:</strong> voters&apos; names, email addresses and choices,
            and any rating or comment left after a meeting.
          </li>
          <li>
            <strong>Connected Google Calendar:</strong> free and busy times, and the events Schedulr
            itself creates. See{' '}
            <a href={`#${s.google.id}`} className={linkClass}>
              Google user data
            </a>
            .
          </li>
          <li>
            <strong>Emails:</strong> the emails we send, whether they were delivered, and, only if
            the host turns it on, whether they were opened or a link in them was clicked.
          </li>
          <li>
            <strong>Technical data:</strong> IP address, browser type and the times of requests, in
            security logs, rate limits and the active-sessions list in your settings.
          </li>
        </List>
      </Section>

      <Section info={s.use}>
        <List>
          <li>
            <strong>To provide the service</strong> (performing our agreement with you): showing
            available times, creating bookings, adding them to calendars, and sending confirmations,
            reminders and follow-ups.
          </li>
          <li>
            <strong>To keep it secure</strong> (our legitimate interest): verifying email addresses,
            stopping spam bookings and bots, limiting repeated requests, and investigating abuse.
          </li>
          <li>
            <strong>To keep you informed about your account:</strong> security notices, such as a
            changed password or email address. We do not send marketing emails.
          </li>
          <li>
            <strong>Where you agree:</strong> connecting Google Calendar, and browser notifications.
            You can withdraw either at any time in Settings.
          </li>
        </List>
        <p>We never sell your data, use it for advertising, or use it to train AI models.</p>
      </Section>

      <Section info={s.google}>
        <p>
          A host can connect a Google account to sign in, and connect Google Calendar to see busy
          times, add bookings as events, and create Google Meet links. Schedulr reads free and busy
          times only: the titles, descriptions and guests of your other events are not stored.
        </p>
        <p>
          Schedulr&apos;s use and transfer of information received from Google APIs adheres to the{' '}
          <External href={GOOGLE_POLICY_URL}>Google API Services User Data Policy</External>,
          including the Limited Use requirements. Google data is used only to provide scheduling
          features you can see. It is not transferred to others except as needed to run the service,
          to comply with the law, or with your consent, and no person reads it unless you ask for
          help, it is needed for security, or the law requires it.
        </p>
        <p>
          You can disconnect your calendar in Settings at any time. That deletes the stored Google
          tokens and imported busy times. You can also remove access from your{' '}
          <External href={GOOGLE_PERMISSIONS_URL}>Google account permissions</External>.
        </p>
      </Section>

      <Section info={s.cookies}>
        <p>
          We use only what the site needs to work. There are no analytics or advertising cookies.
        </p>
        <List>
          <li>
            <strong>Session cookie:</strong> keeps you signed in. It ends after 14 days without use,
            and after 30 days at most.
          </li>
          <li>
            <strong>Security cookies:</strong> protect forms against cross-site request forgery and
            protect the Google sign-in step.
          </li>
          <li>
            <strong>Local storage in your browser:</strong> your light or dark theme, time zone and
            12- or 24-hour clock, so pages show times the way you like.
          </li>
          <li>
            <strong>Bot check:</strong> some forms use Cloudflare Turnstile, which looks at
            technical signals from your browser to tell people from bots.
          </li>
        </List>
      </Section>

      <Section info={s.sharing}>
        <p>
          <strong>Between hosts and invitees.</strong> When you book, the host sees what you
          entered. Invitees see the host&apos;s public profile: name, photo, bio and meeting types.
        </p>
        <p>
          <strong>Service providers</strong> who run parts of Schedulr for us, and may use the data
          only for that:
        </p>
        <List>
          <li>Render: hosting of the website and servers</li>
          <li>Neon: the database</li>
          <li>Resend: sending email</li>
          <li>Backblaze or Cloudflare: storing profile photos and encrypted backups</li>
          <li>Cloudflare: the Turnstile bot check</li>
          <li>Google: sign-in, Calendar and Meet, for hosts who connect them</li>
        </List>
        <p>
          These providers may handle data in countries other than yours, including the United
          States. Where the law requires it, the transfer is covered by the providers&apos; standard
          data-protection terms.
        </p>
        <p>
          <strong>When the law requires it.</strong> We disclose data if we must by law, or to
          protect people from harm or the service from abuse.
        </p>
      </Section>

      <Section info={s.retention}>
        <List>
          <li>
            <strong>Account data:</strong> for as long as the account exists. Deleting your account
            in Settings removes your profile, meeting types, schedule, bookings, polls, connected
            calendars and profile photo.
          </li>
          <li>
            <strong>Bookings:</strong> for as long as the host keeps their account, so they can see
            their history. Invitees can ask the host or us to delete theirs.
          </li>
          <li>
            <strong>Email contents:</strong> deleted automatically after 30 days. A short delivery
            record (address, status and time) is kept so we don&apos;t email addresses that have
            bounced or unsubscribed.
          </li>
          <li>
            <strong>Security logs and rate limits:</strong> a short time, usually days.
          </li>
          <li>
            <strong>Backups:</strong> encrypted backups are kept for 30 days and then deleted.
            Something you deleted may stay in a backup until that backup expires.
          </li>
        </List>
      </Section>

      <Section info={s.security}>
        <p>
          All connections are encrypted (HTTPS). Passwords are hashed with Argon2. Google tokens are
          encrypted, sign-in attempts are limited, and you can see and end your active sessions in
          Settings. Profile photos are re-encoded on upload, so their hidden data, such as GPS
          location, is removed. No system is perfectly secure; if a breach affects you, we will tell
          you as the law requires.
        </p>
      </Section>

      <Section info={s.rights}>
        <p>
          Depending on where you live (for example under the GDPR in the EU and UK, or under
          India&apos;s Digital Personal Data Protection Act), you have the right to:
        </p>
        <List>
          <li>see the data we hold about you, and get a copy</li>
          <li>correct it</li>
          <li>have it deleted</li>
          <li>object to or restrict how we use it, and withdraw consent you gave</li>
          <li>complain to your data-protection authority</li>
        </List>
        <p>
          Hosts can edit or delete most of their data themselves in Settings. Every reminder email
          has an unsubscribe link. For anything else, contact <Contact />. We answer within 30 days.
          Invitees can also ask the host directly, since the host decides about their bookings.
        </p>
      </Section>

      <Section info={s.children}>
        <p>
          Schedulr is not meant for children. You must be at least {MIN_AGE} to create an account.
          If you think a child has given us their data, contact us and we will delete it.
        </p>
      </Section>

      <Section info={s.changes}>
        <p>
          If we change this policy, we update the date at the top. For important changes, we tell
          hosts by email before they take effect. Questions or requests: <Contact />.
        </p>
      </Section>
    </LegalPage>
  );
}

const TERMS = {
  agreement: { id: 'agreement', title: 'The agreement' },
  eligibility: { id: 'eligibility', title: 'Who can use Schedulr' },
  account: { id: 'account', title: 'Your account' },
  hosts: { id: 'hosts', title: 'If you are a host' },
  invitees: { id: 'invitees', title: 'If you book a meeting' },
  acceptable: { id: 'acceptable', title: 'Acceptable use' },
  content: { id: 'content', title: 'Your content' },
  thirdParty: { id: 'third-party', title: 'Google and other services' },
  service: { id: 'service', title: 'Changes, limits and availability' },
  ending: { id: 'ending', title: 'Ending your use' },
  warranty: { id: 'warranty', title: 'Disclaimer' },
  liability: { id: 'liability', title: 'Limitation of liability' },
  law: { id: 'law', title: 'Governing law and changes' },
} as const;

/** `/terms` */
export function TermsRoute() {
  const s = TERMS;
  return (
    <LegalPage
      title="Terms of use"
      sections={Object.values(s)}
      summary={
        <p>
          In short: use Schedulr for real meetings, keep your account safe, respect the people who
          book you, and don&apos;t abuse the service. It is provided as is, without guarantees.
        </p>
      }
    >
      <Section info={s.agreement}>
        <p>
          These terms are an agreement between you and the operator of Schedulr{OPERATOR_NAMED}. You
          accept them when you create an account, book a meeting, or vote on a poll. If you
          don&apos;t agree, please don&apos;t use the service. Our{' '}
          <a href="/privacy" className={linkClass}>
            privacy policy
          </a>{' '}
          explains how we handle personal data.
        </p>
      </Section>

      <Section info={s.eligibility}>
        <p>
          You must be at least {MIN_AGE} years old to create an account, and able to make a binding
          agreement where you live. If you use Schedulr for a company or organisation, you confirm
          that you may accept these terms for it.
        </p>
      </Section>

      <Section info={s.account}>
        <List>
          <li>
            Give a real email address and verify it. Your booking page stays hidden until you do.
          </li>
          <li>
            Keep your password private. You are responsible for what happens under your account.
            Tell us straight away if you think someone else has used it.
          </li>
          <li>
            Usernames are first come, first served. We may reclaim a username that impersonates
            someone, infringes a trademark, or misleads people.
          </li>
          <li>One person, one account. Accounts may not be sold or transferred.</li>
        </List>
      </Section>

      <Section info={s.hosts}>
        <List>
          <li>
            You decide what your booking form asks. Ask only for what you need, and use
            invitees&apos; answers only to arrange and hold the meeting.
          </li>
          <li>
            You are responsible for your own obligations to the people who book you, including under
            privacy and consumer law.
          </li>
          <li>
            Keep your availability accurate, and use the reschedule or cancel options if plans
            change, so invitees are told.
          </li>
          <li>
            Emails that Schedulr sends for you (confirmations, reminders and follow-ups) must be
            about real bookings. Don&apos;t use them for marketing.
          </li>
        </List>
      </Section>

      <Section info={s.invitees}>
        <p>
          A booking is an arrangement between you and the host. Schedulr is not a party to it and is
          not responsible for whether the meeting happens or for what is said in it. Give accurate
          details so the host can reach you. You can reschedule or cancel with the link in your
          confirmation email, within the host&apos;s notice rules. Keep private links (manage, poll
          and one-time links) to yourself: anyone with the link can use it.
        </p>
      </Section>

      <Section info={s.acceptable}>
        <p>You must not:</p>
        <List>
          <li>send spam, phishing or harassment, or impersonate anyone</li>
          <li>book meetings automatically or in bulk, or create fake bookings or accounts</li>
          <li>
            try to get around rate limits, bot checks or security, or access data that isn&apos;t
            yours
          </li>
          <li>scrape the service, or overload it</li>
          <li>upload illegal content or content that infringes someone else&apos;s rights</li>
          <li>use Schedulr for anything unlawful</li>
        </List>
      </Section>

      <Section info={s.content}>
        <p>
          You keep ownership of what you add: your profile, photo, meeting descriptions and email
          wording. You allow us to store, copy and display it only as needed to run Schedulr for
          you, for example to show your booking page to invitees. This permission ends when you
          delete the content or your account, apart from copies in backups until they expire.
        </p>
      </Section>

      <Section info={s.thirdParty}>
        <p>
          Connecting Google means Google&apos;s own terms also apply to your Google account. We are
          not responsible for outages or changes in Google or any other outside service. If one
          stops working, the features that depend on it, such as calendar sync, may stop too.
        </p>
      </Section>

      <Section info={s.service}>
        <p>
          We are always improving Schedulr. We may add, change or remove features, and set fair
          limits such as the number of emails sent each day. We aim to keep the service running, but
          it may sometimes be unavailable for maintenance or because of problems outside our
          control.
        </p>
      </Section>

      <Section info={s.ending}>
        <p>
          You can delete your account at any time in Settings. We may suspend or delete an account
          that breaks these terms or puts other people or the service at risk. Where reasonable, we
          will warn you first and give you time to respond. If we ever shut Schedulr down, we will
          give hosts at least 30 days&apos; notice by email.
        </p>
      </Section>

      <Section info={s.warranty}>
        <p>
          Schedulr is provided &quot;as is&quot; and &quot;as available&quot;. As far as the law
          allows, we give no promises that it will be uninterrupted, error-free, or suitable for a
          particular purpose. Keep your own record of meetings that really matter.
        </p>
      </Section>

      <Section info={s.liability}>
        <p>
          As far as the law allows, {OPERATOR} is not liable for indirect or consequential losses,
          such as lost business, lost profit or a missed meeting caused by a technical problem.
          Nothing in these terms limits liability that the law does not allow to be limited, such as
          for fraud, or for death or injury caused by negligence.
        </p>
      </Section>

      <Section info={s.law}>
        <p>
          These terms are governed by the laws of the country where the operator is based. If you
          are a consumer, you also keep any protections the law where you live gives you. If one
          part of these terms can&apos;t be enforced, the rest still applies.
        </p>
        <p>
          We may update these terms. The date at the top shows the latest version, and for important
          changes we tell hosts by email before they take effect. If you keep using Schedulr after
          that, the new terms apply. Questions: <Contact />.
        </p>
      </Section>
    </LegalPage>
  );
}
