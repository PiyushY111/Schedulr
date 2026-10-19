import { describe, expect, it, vi } from 'vitest';

import type { SendEmail, SendEmailInput, TemplateKey } from '@scheduler/email-engine';
import type { PollEmailPayload } from '@scheduler/jobs';

import { sendPollEmail } from '../poll-email';

/** Phase 11 M4: each `poll-email` kind maps to its registry template and data. */
const LINK = 'https://app.test/p/poll-token';
const data = {
  name: 'Sam Lee',
  pollTitle: 'Planning sync',
  hostName: 'Asha Rao',
  deadline: '2026-10-09T12:00:00Z',
  timeZone: 'Asia/Kolkata',
};
const fields = { ...data };

function capture() {
  const sent: SendEmailInput<TemplateKey>[] = [];
  const sendEmail = vi.fn((input: SendEmailInput<TemplateKey>) => {
    sent.push(input);
    return Promise.resolve({ messageId: 'm', deduped: false, status: 'QUEUED' as const });
  }) as unknown as SendEmail;
  return { sent, sendEmail };
}

async function send(payload: PollEmailPayload) {
  const { sent, sendEmail } = capture();
  await sendPollEmail(sendEmail, payload, 'job-1');
  return sent[0];
}

describe('sendPollEmail', () => {
  it.each([
    ['invite', 'poll.invite'],
    ['vote-receipt', 'poll.vote-receipt'],
    ['reminder', 'poll.reminder'],
  ] as const)(
    'sends %s to the voter from "<host> via Schedulr", with the link',
    async (kind, template) => {
      const email = await send({ kind, to: 'sam@example.com', data: { ...data, link: LINK } });

      expect(email).toEqual({
        to: { email: 'sam@example.com', name: 'Sam Lee' },
        category: 'TRANSACTIONAL',
        dedupeKey: 'job-1',
        fromName: 'Asha Rao via Schedulr',
        template,
        data: { ...fields, link: LINK },
      });
    },
  );

  it.each(['invite', 'vote-receipt', 'reminder'] as const)(
    'passes an empty link to %s when none came (the template schema refuses it)',
    async (kind) => {
      const email = await send({ kind, to: 'sam@example.com', data });

      expect(email?.data).toMatchObject({ link: '' });
    },
  );

  it('sends the cancellation with the poll fields only', async () => {
    const email = await send({ kind: 'cancelled', to: 'sam@example.com', data });

    expect(email).toMatchObject({ template: 'poll.cancelled', data: fields });
  });

  it('sends the chosen time when the poll is finalized', async () => {
    const chosen = { startUtc: '2026-10-10T05:00:00Z', endUtc: '2026-10-10T05:30:00Z' };

    const email = await send({
      kind: 'finalized',
      to: 'sam@example.com',
      data: { ...data, ...chosen },
    });
    const missing = await send({ kind: 'finalized', to: 'sam@example.com', data });

    expect(email).toMatchObject({ template: 'poll.finalized', data: { ...fields, ...chosen } });
    expect(missing?.data).toMatchObject({ startUtc: '', endUtc: '' });
  });

  it.each(['owner-closing', 'owner-closed'] as const)(
    'sends %s to the owner from the scheduler itself, with the summary',
    async (kind) => {
      const email = await send({
        kind,
        to: 'asha@example.com',
        data: { ...data, link: LINK, summary: 'Thu 10:30: 3 yes' },
      });
      const bare = await send({ kind, to: 'asha@example.com', data });

      expect(email).toMatchObject({
        template: `poll.${kind}`,
        fromName: undefined,
        data: { ...fields, summary: 'Thu 10:30: 3 yes', link: LINK },
      });
      expect(bare?.data).toMatchObject({ summary: '', link: '' });
    },
  );
});
