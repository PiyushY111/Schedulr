import type { TemplateVars } from './render';
import { variablesFor } from './whitelist';
import type { NotificationTrigger } from './whitelist';

/** Example values for every variable: the editor's preview when no real booking is chosen. */
const SAMPLES: Readonly<Record<string, string>> = {
  'invitee.name': 'Ann Lee',
  'invitee.first_name': 'Ann',
  'invitee.email': 'ann@example.com',
  'owner.name': 'Asha Rao',
  'owner.message': 'Something came up on my side, sorry! Could you pick another time?',
  'event.title': 'Intro call',
  'event.duration': '30 minutes',
  'booking.date': 'Monday, 5 October 2026',
  'booking.time': '10:00 – 10:30',
  'booking.timezone': 'Europe/London',
  'booking.location': 'Google Meet',
  'booking.meeting_url': 'https://meet.google.com/abc-defg-hij',
  'booking.manage_url': 'https://scheduler.example.com/manage/sample',
  'booking.previous_date': 'Friday, 2 October 2026',
  'booking.previous_time': '14:00 – 14:30',
  'booking.cancel_reason': 'A conflicting meeting',
  'booking.rebook_url': 'https://scheduler.example.com/asha/intro-call',
  'booking.starts_in': 'in 1 hour',
  'booking.feedback_url': 'https://scheduler.example.com/f/sample',
  'booking.reschedule_url':
    'https://scheduler.example.com/asha/intro-call?rescheduleRequest=sample',
};

const SAMPLE_ANSWERS: Readonly<Record<string, string>> = {
  'booking.answers.company': 'Acme Ltd',
  'booking.answers.role': 'Head of Operations',
};

export function sampleVars(trigger: NotificationTrigger): TemplateVars {
  const specs = variablesFor(trigger);
  const withAnswers = specs.some((spec) => spec.name === 'booking.answers.*');
  const vars: Record<string, string> = withAnswers ? { ...SAMPLE_ANSWERS } : {};
  for (const { name } of specs) {
    const sample = SAMPLES[name];
    if (sample !== undefined) vars[name] = sample;
  }
  return vars;
}
