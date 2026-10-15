import type { SendEmail, SendEmailResult } from '@scheduler/email-engine';
import type { PollEmailPayload } from '@scheduler/jobs';

const TEMPLATE = {
  invite: 'poll.invite',
  'vote-receipt': 'poll.vote-receipt',
  cancelled: 'poll.cancelled',
  finalized: 'poll.finalized',
  reminder: 'poll.reminder',
  'owner-closing': 'poll.owner-closing',
  'owner-closed': 'poll.owner-closed',
} as const;

/**
 * Phase 11 M4 `poll-email` → registry templates. `dedupeKey` is the job id, so a retried job never
 * stores a second message. A missing edit link is refused by the template schema.
 */
export function sendPollEmail(
  sendEmail: SendEmail,
  { kind, to, data }: PollEmailPayload,
  dedupeKey: string | undefined,
): Promise<SendEmailResult> {
  const base = {
    to: { email: to, name: data.name },
    category: 'TRANSACTIONAL',
    dedupeKey,
    fromName: `${data.hostName} via Scheduler`,
  } as const;
  const fields = {
    name: data.name,
    pollTitle: data.pollTitle,
    hostName: data.hostName,
    deadline: data.deadline,
    timeZone: data.timeZone,
  };
  switch (kind) {
    case 'invite':
      return sendEmail({
        ...base,
        template: TEMPLATE.invite,
        data: { ...fields, link: data.link ?? '' },
      });
    case 'vote-receipt':
      return sendEmail({
        ...base,
        template: TEMPLATE['vote-receipt'],
        data: { ...fields, link: data.link ?? '' },
      });
    case 'cancelled':
      return sendEmail({ ...base, template: TEMPLATE.cancelled, data: fields });
    case 'finalized':
      return sendEmail({
        ...base,
        template: TEMPLATE.finalized,
        data: { ...fields, startUtc: data.startUtc ?? '', endUtc: data.endUtc ?? '' },
      });
    case 'reminder':
      return sendEmail({
        ...base,
        template: TEMPLATE.reminder,
        data: { ...fields, link: data.link ?? '' },
      });
    case 'owner-closing':
    case 'owner-closed':
      // To the owner: from the scheduler itself, not "<owner> via Scheduler".
      return sendEmail({
        ...base,
        fromName: undefined,
        template: TEMPLATE[kind],
        data: { ...fields, summary: data.summary ?? '', link: data.link ?? '' },
      });
  }
}
