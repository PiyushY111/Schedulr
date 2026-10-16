import type * as React from 'react';

import { Card, CardContent } from '@scheduler/ui';

import { env } from '../../lib/env.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

/** Phase 8 M10, multi-user 2026-10-16: plain-language legal pages for hosts and invitees. */
const LAST_UPDATED = '16 October 2026';
const OPERATOR = env.VITE_OPERATOR_NAME ?? 'the operator of this scheduling site';
const GOOGLE_POLICY_URL = 'https://developers.google.com/terms/api-services-user-data-policy';

function Contact() {
  const email = env.VITE_CONTACT_EMAIL;
  if (email === undefined) return <>the operator of this site</>;
  return (
    <a href={`mailto:${email}`} className="font-medium text-primary underline underline-offset-4">
      {email}
    </a>
  );
}

function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  useDocumentTitle(title);
  return (
    <Card className="shadow-lg">
      <CardContent className="space-y-6 p-6 text-sm leading-relaxed sm:p-8">
        <header className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          <p className="text-muted-foreground">Last updated {LAST_UPDATED}</p>
        </header>
        {children}
      </CardContent>
    </Card>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

const List = ({ children }: { children: React.ReactNode }) => (
  <ul className="list-disc space-y-1 pl-5">{children}</ul>
);

/** `/privacy` */
export function PrivacyRoute() {
  return (
    <LegalPage title="Privacy policy">
      <p>
        This site is run by {OPERATOR}. Anyone can create an account (a &quot;host&quot;) and share
        a booking page; people who book are &quot;invitees&quot;. This page explains what
        information is collected, why, and what you can ask for.
      </p>
      <Section title="What we collect">
        <List>
          <li>
            <strong>When you create an account:</strong> your name, email address, username, time
            zone, a securely hashed password (or your Google sign-in), and your scheduling settings.
          </li>
          <li>
            <strong>When you book:</strong> your name, email address, time zone, any answers you
            give on the booking form, and the time you chose.
          </li>
          <li>
            <strong>When you vote on a poll:</strong> your name, email address and answers.
          </li>
          <li>
            <strong>The host&apos;s calendar:</strong> only busy and free times, to avoid
            double-booking. Event titles and details from the host&apos;s calendar are not stored.
          </li>
          <li>
            <strong>Email delivery records:</strong> whether booking emails were delivered, and, if
            the host turns it on, whether they were opened or a link was clicked.
          </li>
          <li>
            <strong>Technical data:</strong> IP addresses in short-lived security logs and rate
            limits, to stop abuse.
          </li>
        </List>
      </Section>
      <Section title="Why we use it">
        <p>
          Only to schedule, confirm, remind you about, reschedule or cancel the meeting, and to keep
          the service secure. Your information is not sold, and it is not used for advertising.
        </p>
      </Section>
      <Section title="Google user data">
        <p>
          The host connects their Google Calendar to read free and busy times, create events and add
          Google Meet links. This site&apos;s use and transfer of information received from Google
          APIs adheres to the{' '}
          <a
            href={GOOGLE_POLICY_URL}
            className="font-medium text-primary underline underline-offset-4"
            rel="noopener noreferrer"
            target="_blank"
          >
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements. Google data is used only to provide scheduling
          and is never shared with third parties, except as needed to run the service.
        </p>
      </Section>
      <Section title="Who processes it">
        <List>
          <li>Google, for the host&apos;s calendar and Meet links.</li>
          <li>The hosting, database and email-delivery providers this site runs on.</li>
        </List>
      </Section>
      <Section title="How long we keep it">
        <p>
          Booking records are kept while the host needs them for their schedule. When a host deletes
          their account, their bookings and settings are deleted with it. Email bodies are deleted
          automatically after a set period; delivery records and security logs are kept for a short
          time.
        </p>
      </Section>
      <Section title="Your rights">
        <p>
          You can ask to see, correct or delete your information, or stop reminder emails (every
          reminder has an unsubscribe link). Invitees can also ask the host directly, since the host
          controls their bookings. Contact <Contact />.
        </p>
      </Section>
    </LegalPage>
  );
}

/** `/terms` */
export function TermsRoute() {
  return (
    <LegalPage title="Terms of use">
      <p>
        This scheduling site is run by {OPERATOR}. By creating an account, booking a meeting or
        voting on a poll here, you agree to these terms.
      </p>
      <Section title="Using the site">
        <List>
          <li>Give accurate details when you book, so the host can reach you.</li>
          <li>
            Don&apos;t misuse the site: no automated booking, spam, or attempts to break its
            security.
          </li>
          <li>Keep private links (manage, poll and single-use links) to yourself.</li>
        </List>
      </Section>
      <Section title="Your account">
        <List>
          <li>You are responsible for what happens under your account; keep your password safe.</li>
          <li>
            Use your booking page for real meetings only. Accounts used for spam, phishing or abuse
            may be suspended or deleted.
          </li>
          <li>You can delete your account at any time from Settings.</li>
        </List>
      </Section>
      <Section title="Bookings">
        <p>
          A booking is an arrangement between you and the host. The host may reschedule or cancel
          it, and you can do the same through the link in your confirmation email, within the
          host&apos;s notice rules.
        </p>
      </Section>
      <Section title="No warranty">
        <p>
          The site is provided as is. It is built to be reliable, but there is no guarantee that it
          will always be available or error-free, and neither the operator nor the host is liable
          for missed or incorrect bookings caused by technical problems.
        </p>
      </Section>
      <Section title="Changes and contact">
        <p>
          These terms may change; the date above shows the latest version. Questions: <Contact />.
        </p>
      </Section>
    </LegalPage>
  );
}
