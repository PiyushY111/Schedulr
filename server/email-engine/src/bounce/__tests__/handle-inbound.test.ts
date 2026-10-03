import { readFileSync } from 'node:fs';

import { beforeEach, describe, expect, it } from 'vitest';

import {
  buildEmailMessage,
  createAttendee,
  createBooking,
  createEventType,
  createOwner,
} from '@scheduler/testing';

import { useHarness } from '../../__tests__/harness';
import { handleInbound } from '../handle-inbound';
import { readInbound } from '../parse-reports';

const NOW = Date.UTC(2026, 9, 4, 10);
const h = useHarness();
const deps = () => ({ store: h.store, clock: { now: () => NOW } });

let message: { id: string; messageIdHdr: string; toEmail: string };
let bookingId: string;

beforeEach(async () => {
  const { user } = await createOwner(h.prisma);
  const eventType = await createEventType(h.prisma, user.id);
  ({ id: bookingId } = await createBooking(h.prisma, {
    hostId: user.id,
    eventTypeId: eventType.id,
  }));
  const attendee = await createAttendee(h.prisma, bookingId, { email: 'sam@example.org' });
  message = await h.prisma.emailMessage.create({
    data: buildEmailMessage({ status: 'SENT', toEmail: attendee.email, bookingId }),
  });
});

const report = (name: string, { xid = message.id, msgid = message.messageIdHdr } = {}) =>
  readInbound(
    readFileSync(new URL(`../__fixtures__/${name}`, import.meta.url), 'latin1')
      .replaceAll('{VERP}', 'b+x@bounce.example.com')
      .replaceAll('{MSGID}', msgid)
      .replaceAll('{XID}', xid),
  );
const viaVerp = () => ({ verpMessageId: message.id, feedbackLoop: false });
const viaFbl = { verpMessageId: null, feedbackLoop: true };
const state = async () => ({
  row: await h.prisma.emailMessage.findUniqueOrThrow({
    where: { id: message.id },
    include: { events: true },
  }),
  suppressions: await h.prisma.suppression.findMany(),
  booking: await h.prisma.booking.findUniqueOrThrow({ where: { id: bookingId } }),
});

describe('handleInbound', () => {
  it('a hard DSN: SENT → BOUNCED, suppression, booking flagged', async () => {
    expect(await handleInbound(deps(), report('postfix-dsn.eml'), viaVerp())).toEqual({
      action: 'bounced',
      messageId: message.id,
    });

    const { row, suppressions, booking } = await state();
    expect(row.status).toBe('BOUNCED');
    expect(row.events).toMatchObject([
      {
        type: 'BOUNCED_ASYNC',
        detail: {
          bounce: 'hard',
          enhancedStatus: '5.1.1',
          dsnAction: 'failed',
          reportingMta: 'mx.example.org',
        },
      },
    ]);
    expect(suppressions).toMatchObject([{ email: 'sam@example.org', reason: 'HARD_BOUNCE' }]);
    expect(booking.emailIssue).toBe('BOUNCED');
  });

  it('the same DSN twice: one BOUNCED event, one suppression', async () => {
    await handleInbound(deps(), report('postfix-dsn.eml'), viaVerp());

    expect(await handleInbound(deps(), report('postfix-dsn.eml'), viaVerp())).toEqual({
      action: 'already-applied',
      messageId: message.id,
    });
    const { row, suppressions } = await state();
    expect(row.events).toHaveLength(1);
    expect(suppressions).toHaveLength(1);
  });

  it('matches by X-Scheduler-Message-ID when there is no VERP', async () => {
    expect(
      await handleInbound(deps(), report('exchange-dsn.eml'), {
        verpMessageId: null,
        feedbackLoop: false,
      }),
    ).toMatchObject({
      action: 'bounced',
    });
  });

  it('falls back to the Message-ID header', async () => {
    expect(
      await handleInbound(deps(), report('postfix-dsn.eml', { xid: 'not-a-uuid' }), {
        verpMessageId: null,
        feedbackLoop: false,
      }),
    ).toMatchObject({ action: 'bounced' });
  });

  it('a delayed DSN only adds a timeline event', async () => {
    expect(await handleInbound(deps(), report('delayed-dsn.eml'), viaVerp())).toEqual({
      action: 'delayed',
      messageId: message.id,
    });

    const { row, suppressions } = await state();
    expect(row.status).toBe('SENT');
    expect(row.events).toMatchObject([
      { type: 'DEFERRED', detail: { dsnAction: 'delayed', enhancedStatus: '4.4.1' } },
    ]);
    expect(suppressions).toEqual([]);
  });

  it('a mailbox-full DSN bounces without suppressing (first time)', async () => {
    await handleInbound(deps(), report('exim-dsn.eml'), viaVerp());

    const { row, suppressions } = await state();
    expect(row.status).toBe('BOUNCED');
    expect(suppressions).toEqual([]);
  });

  it('picks our recipient out of a multi-recipient DSN', async () => {
    await h.prisma.emailMessage.update({
      where: { id: message.id },
      data: { toEmail: 'three@example.org' },
    });

    await handleInbound(deps(), report('multi-recipient-dsn.eml'), viaVerp());

    expect((await state()).row.events[0]?.detail).toMatchObject({
      enhancedStatus: '5.7.1',
      bounce: 'policy',
    });
  });

  it('ARF abuse (Yahoo) at the feedback-loop address: COMPLAINED + suppression', async () => {
    expect(await handleInbound(deps(), report('yahoo-arf.eml'), viaFbl)).toEqual({
      action: 'complained',
      messageId: message.id,
    });

    const { row, suppressions, booking } = await state();
    expect(row.status).toBe('COMPLAINED');
    expect(suppressions).toMatchObject([{ reason: 'COMPLAINT' }]);
    expect(booking.emailIssue).toBe('COMPLAINED');
  });

  it('ARF with a redacted recipient (JMRP) is matched through the returned headers', async () => {
    expect(await handleInbound(deps(), report('jmrp-arf.eml'), viaFbl)).toMatchObject({
      action: 'complained',
    });
  });

  it('ignores not-spam reports, auto-replies, unknown mail and non-ARF mail to fbl@', async () => {
    expect(await handleInbound(deps(), report('not-spam-arf.eml'), viaFbl)).toEqual({
      action: 'ignored',
      reason: 'feedback-type',
    });
    expect(await handleInbound(deps(), report('auto-reply.eml'), viaVerp())).toEqual({
      action: 'ignored',
      reason: 'auto-reply',
    });
    expect(await handleInbound(deps(), report('unknown.eml'), viaVerp())).toEqual({
      action: 'ignored',
      reason: 'unknown',
    });
    expect(await handleInbound(deps(), report('postfix-dsn.eml'), viaFbl)).toEqual({
      action: 'ignored',
      reason: 'not-arf',
    });
    expect((await state()).suppressions).toEqual([]);
  });

  it('a report about a message we never sent is unmatched', async () => {
    expect(
      await handleInbound(
        deps(),
        report('postfix-dsn.eml', {
          xid: '00000000-0000-4000-8000-000000000000',
          msgid: '<nope@x>',
        }),
        {
          verpMessageId: null,
          feedbackLoop: false,
        },
      ),
    ).toEqual({ action: 'unmatched' });
  });

  it('a DSN that reports success is not a failure', async () => {
    await h.prisma.emailMessage.update({
      where: { id: message.id },
      data: { toEmail: 'two@example.org' },
    });
    const parsed = report('multi-recipient-dsn.eml');
    const onlyDelivered =
      parsed.kind === 'DSN'
        ? {
            ...parsed,
            recipients: parsed.recipients.filter((block) => block.action === 'delivered'),
          }
        : parsed;

    expect(await handleInbound(deps(), onlyDelivered, viaVerp())).toEqual({
      action: 'ignored',
      reason: 'not-a-failure',
    });
  });
});
