import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Button } from '@scheduler/ui';

import { setupStatusQueryOptions } from '../../features/auth/api.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

/** A still picture of what invitees see: one day, a few open times, one just booked. */
const SAMPLE_TIMES = ['09:30', '11:00', '14:00', '16:30'] as const;
const BOOKED = '14:00';

const POINTS = [
  {
    title: 'Your own booking page',
    body: 'Share one link. People pick a time that suits them in their own time zone.',
  },
  {
    title: 'No double-booking',
    body: 'Connect Google Calendar and busy times disappear from your page.',
  },
  {
    title: 'Reminders built in',
    body: 'Confirmations, reminders and reschedule links go out by email for you.',
  },
] as const;

function SamplePage() {
  return (
    <figure
      aria-label="Example booking page"
      className="relative mx-auto w-full max-w-xs rounded-xl border bg-card p-5 shadow-lg sm:rotate-1"
    >
      <figcaption className="space-y-0.5">
        <p className="text-sm text-muted-foreground">30 minute intro call</p>
        <p className="text-lg font-semibold tracking-tight">Thursday 22 October</p>
      </figcaption>
      <ul className="mt-4 space-y-2" aria-hidden="true">
        {SAMPLE_TIMES.map((time) =>
          time === BOOKED ? (
            <li
              key={time}
              className="flex items-center justify-between rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground"
            >
              {time}
              <span className="flex items-center gap-1 text-xs font-medium">
                <Check className="h-3.5 w-3.5" /> Booked
              </span>
            </li>
          ) : (
            <li
              key={time}
              className="rounded-lg border px-4 py-2.5 text-sm font-medium text-foreground/80"
            >
              {time}
            </li>
          ),
        )}
      </ul>
    </figure>
  );
}

/** `/` for anonymous visitors (multi-user): what this is, and the way in. */
export function LandingRoute() {
  useDocumentTitle('Schedulr');
  const { data: status } = useQuery(setupStatusQueryOptions);

  return (
    <div className="space-y-16 py-4 sm:py-8">
      <section
        aria-labelledby="landing-title"
        className="grid items-center gap-10 md:grid-cols-[1.2fr_1fr]"
      >
        <div className="space-y-6">
          <h1
            id="landing-title"
            className="text-4xl font-bold leading-[1.05] tracking-tight text-balance sm:text-5xl"
          >
            Let people book time with you, without the back-and-forth.
          </h1>
          <p className="max-w-prose text-lg text-muted-foreground">
            Set the hours you are free, share your page, and meetings land in your calendar.
          </p>
          <div className="flex flex-wrap gap-3">
            {status?.signupOpen && (
              <Button asChild size="lg">
                <Link to="/auth/signup">Create an account</Link>
              </Button>
            )}
            <Button asChild size="lg" variant="outline">
              <Link to="/auth/login">Sign in</Link>
            </Button>
          </div>
        </div>
        <SamplePage />
      </section>

      <section aria-label="What you get" className="grid gap-8 border-t pt-10 sm:grid-cols-3">
        {POINTS.map((point) => (
          <div key={point.title} className="space-y-1.5">
            <h2 className="font-semibold">{point.title}</h2>
            <p className="text-sm leading-relaxed text-muted-foreground">{point.body}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
