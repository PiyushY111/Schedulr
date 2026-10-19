import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc } from '@scheduler/scheduling';
import type { BookingConfirmation, PollCreate } from '@scheduler/shared';
import { createTokenCipher } from '@scheduler/shared/crypto';

import { fixedClock } from '../../../lib/clock';
import { AppError, ValidationError } from '../../../lib/errors';
import { hashToken } from '../../../lib/tokens';
import type { SlotEventType } from '../../availability/repository';
import type { InternalBookingCommand } from '../../bookings/booking.service';
import { VoterExistsError } from '../repository';
import type { NewPoll, PollRecord, PollRepository, PollVoterRecord } from '../repository';
import { createPollService } from '../service';
import type { PollEmail } from '../service';

/** Phase 11 M4: the poll rules, against fakes (the HTTP suite covers the database). */

const NOW = fromIsoUtc('2026-10-14T12:00:00Z');
const OWNER = 'owner-1';
const cipher = createTokenCipher({ activeKeyId: 1, keys: new Map([[1, Buffer.alloc(32, 9)]]) });
const at = (iso: string) => fromIsoUtc(iso);

const INPUT: PollCreate = {
  title: 'Quarterly planning',
  durationMin: 60,
  location: null,
  timeZone: 'UTC',
  deadline: '2026-10-16T12:00:00Z',
  holdSlots: false,
  showVoterNames: true,
  options: [
    { startUtc: '2026-10-19T09:00:00Z' },
    { startUtc: '2026-10-19T11:00:00Z' },
    { startUtc: '2026-10-20T09:00:00Z' },
  ],
  invitees: [],
};

const EVENT: SlotEventType = {
  id: 'hidden-1',
  ownerId: OWNER,
  durations: [60],
  defaultDuration: 60,
  weekStart: 'MONDAY',
  secret: false,
  kind: 'ONE_ON_ONE',
  hosts: [OWNER],
  settings: {} as SlotEventType['settings'],
};

/** A stored poll as the repository returns it after `create`. */
function recordOf(poll: NewPoll, overrides: Partial<PollRecord> = {}): PollRecord {
  return {
    id: poll.id,
    ownerId: poll.ownerId,
    eventTypeId: 'hidden-1',
    title: poll.title,
    description: poll.description,
    durationMin: poll.durationMin,
    timeZone: poll.timeZone,
    deadline: poll.deadline,
    holdSlots: poll.holdSlots,
    showVoterNames: poll.showVoterNames,
    status: 'OPEN',
    encryptedToken: poll.encryptedToken,
    finalizedOptionId: null,
    bookingId: null,
    bookingUid: null,
    closedAt: null,
    createdAt: NOW,
    locations: [],
    ownerName: 'Asha Rao',
    ownerUsername: 'asha',
    options: poll.options.map((option, position) => ({
      id: `opt-${String(position)}`,
      ...option,
      position,
    })),
    voters: poll.invitees.map((invitee, index) => ({
      id: `inv-${String(index)}`,
      name: invitee.name,
      email: invitee.email,
      invited: true,
      votedAt: null,
      votes: [],
    })),
    ...overrides,
  };
}

const voter = (overrides: Partial<PollVoterRecord> = {}): PollVoterRecord => ({
  id: 'voter-1',
  name: 'Sam',
  email: 'sam@example.test',
  invited: false,
  votedAt: NOW,
  votes: [],
  ...overrides,
});

interface SetupOptions {
  /** ISO start → what `availability.check` answers (default 'ok'). */
  outcomes?: Record<string, string>;
  holdError?: Error | null;
}

function setup({ outcomes = {}, holdError = null }: SetupOptions = {}) {
  let stored: PollRecord | null = null;
  const tokens: { poll?: string } = {};
  const polls = {
    create: vi.fn((poll: NewPoll) => {
      stored = recordOf(poll);
      return Promise.resolve(stored);
    }),
    discard: vi.fn(() => Promise.resolve()),
    findOwned: vi.fn(() => Promise.resolve(stored)),
    findById: vi.fn(() => Promise.resolve(stored)),
    findByTokenHash: vi.fn(() => Promise.resolve(stored)),
    list: vi.fn(() => Promise.resolve([])),
    update: vi.fn(() => Promise.resolve(true)),
    cancel: vi.fn(() => Promise.resolve(true)),
    addInvitees: vi.fn(() => Promise.resolve()),
    removeVoters: vi.fn(() => Promise.resolve(1)),
    findVoterByEmail: vi.fn((): Promise<PollVoterRecord | null> => Promise.resolve(null)),
    findVoterByEditTokenHash: vi.fn((): Promise<(PollVoterRecord & { pollId: string }) | null> =>
      Promise.resolve(null),
    ),
    createVoterWithVotes: vi.fn(
      (_pollId: string, row: { name: string; email: string }, votes: PollVoterRecord['votes']) =>
        Promise.resolve(voter({ name: row.name, email: row.email, votes })),
    ),
    replaceVotes: vi.fn((_id: string, votes: PollVoterRecord['votes']) =>
      Promise.resolve(voter({ votes })),
    ),
    rotateEditToken: vi.fn(() => Promise.resolve()),
  } satisfies PollRepository;
  const availability = {
    eventTypeFor: vi.fn(() => Promise.resolve(EVENT)),
    check: vi.fn((_event: SlotEventType, start: number) =>
      Promise.resolve((outcomes[new Date(start).toISOString()] as 'ok' | undefined) ?? 'ok'),
    ),
    freeSlotsFor: vi.fn(() => Promise.resolve({ timeZone: 'UTC', duration: 60, days: [] })),
  };
  const holds = {
    create: vi.fn(() => (holdError === null ? Promise.resolve([]) : Promise.reject(holdError))),
    releaseBySource: vi.fn(() => Promise.resolve(3)),
    extendBySource: vi.fn(() => Promise.resolve(3)),
    activeFor: vi.fn(() => Promise.resolve([])),
  };
  const emails: PollEmail[] = [];
  const sendEmail = vi.fn((email: PollEmail) => {
    emails.push(email);
    return Promise.resolve();
  });
  const notifyVote = vi.fn(() => Promise.resolve());
  const bookings = {
    createInternal: vi.fn((command: InternalBookingCommand) =>
      Promise.resolve({ uid: 'bk_poll', command } as unknown as BookingConfirmation),
    ),
  };
  const jobs = {
    schedule: vi.fn(() => Promise.resolve()),
    cancel: vi.fn(() => Promise.resolve()),
  };
  const botGuard = { challengeFor: vi.fn(() => null), check: vi.fn(() => Promise.resolve()) };
  const service = createPollService({
    polls,
    availability,
    holds: holds,
    cipher,
    clock: fixedClock(NOW),
    webUrl: 'https://cal.example.test',
    sendEmail,
    notifyVote,
    botGuard,
    bookings,
    jobs,
  });
  const current = () => {
    if (stored === null) throw new Error('no poll yet');
    return stored;
  };
  const setStored = (poll: PollRecord) => {
    stored = poll;
  };
  return {
    service,
    polls,
    availability,
    holds,
    emails,
    notifyVote,
    botGuard,
    bookings,
    jobs,
    current,
    setStored,
    tokens,
  };
}

async function created(setupResult: ReturnType<typeof setup>, input: Partial<PollCreate> = {}) {
  const poll = await setupResult.service.create(OWNER, { ...INPUT, ...input });
  return { poll, token: poll.url.split('/p/')[1] ?? '' };
}

describe('creating a poll', () => {
  it('stores the poll with its sorted options and answers its public link', async () => {
    const s = setup();

    const { poll, token } = await created(s, {
      options: [...INPUT.options].reverse(),
    });

    const row = s.polls.create.mock.calls[0]?.[0];
    expect(row?.options.map((option) => option.start)).toEqual([
      at('2026-10-19T09:00:00Z'),
      at('2026-10-19T11:00:00Z'),
      at('2026-10-20T09:00:00Z'),
    ]);
    expect(row?.publicTokenHash).toBe(hashToken(token));
    expect(poll.url).toMatch(/^https:\/\/cal\.example\.test\/p\/[\w-]{43}$/);
    expect(poll.options).toHaveLength(3);
  });

  it.each([
    [
      'overlapping times',
      [
        { startUtc: '2026-10-19T09:00:00Z' },
        { startUtc: '2026-10-19T09:30:00Z' },
        { startUtc: '2026-10-20T09:00:00Z' },
      ],
    ],
    [
      'a time less than an hour after voting closes',
      [
        { startUtc: '2026-10-16T12:30:00Z' },
        { startUtc: '2026-10-19T11:00:00Z' },
        { startUtc: '2026-10-20T09:00:00Z' },
      ],
    ],
    [
      'a time off the 5-minute grid',
      [
        { startUtc: '2026-10-19T09:02:00Z' },
        { startUtc: '2026-10-19T11:00:00Z' },
        { startUtc: '2026-10-20T09:00:00Z' },
      ],
    ],
  ])('refuses %s with 400 before storing anything', async (_label, options) => {
    const s = setup();

    await expect(created(s, { options })).rejects.toBeInstanceOf(ValidationError);
    expect(s.polls.create).not.toHaveBeenCalled();
  });

  it('refuses a deadline in the past', async () => {
    const s = setup();

    await expect(created(s, { deadline: '2026-10-14T11:00:00Z' })).rejects.toMatchObject({
      details: { body: { fieldErrors: { deadline: [expect.any(String)] } } },
    });
  });

  it('answers 409 naming the times that are not free, and undoes the create', async () => {
    const s = setup({ outcomes: { '2026-10-19T11:00:00.000Z': 'taken' } });

    const refused = created(s);

    await expect(refused).rejects.toBeInstanceOf(AppError);
    await expect(refused).rejects.toMatchObject({
      status: 409,
      details: { unavailable: [{ startUtc: '2026-10-19T11:00:00Z', reason: 'taken' }] },
    });
    expect(s.polls.discard).toHaveBeenCalledWith(OWNER, expect.any(String));
  });

  it('holds every option until the deadline when asked, and not otherwise', async () => {
    const withHolds = setup();
    const without = setup();

    await created(withHolds, { holdSlots: true });
    await created(without);

    expect(withHolds.holds.create).toHaveBeenCalledWith(
      OWNER,
      [0, 1, 2].map((position): unknown =>
        expect.objectContaining({
          source: 'POLL',
          optionRef: `opt-${String(position)}`,
          expiresAt: at('2026-10-16T12:00:00Z'),
        }),
      ),
    );
    expect(without.holds.create).not.toHaveBeenCalled();
  });

  it('undoes the create when a time was taken before it could be held', async () => {
    const s = setup({ holdError: new AppError('SLOT_HELD', 409, 'held') });

    await expect(created(s, { holdSlots: true })).rejects.toMatchObject({ status: 409 });
    expect(s.polls.discard).toHaveBeenCalled();
  });

  it('emails each invitee a personal link that matches their stored edit token', async () => {
    const s = setup();

    const { token } = await created(s, {
      invitees: [{ name: 'Sam Lee', email: 'sam@example.test' }],
    });

    const [invite] = s.emails;
    const row = s.polls.create.mock.calls[0]?.[0].invitees[0];
    expect(invite).toMatchObject({ kind: 'invite', to: 'sam@example.test' });
    const editToken = invite?.link?.split(`/p/${token}/v/`)[1] ?? '';
    expect(row?.editTokenHash).toBe(hashToken(editToken));
  });

  it('serves the builder free slots through a draft event of the chosen duration', async () => {
    const s = setup();

    await s.service.freeSlots(OWNER, {
      from: '2026-10-19',
      to: '2026-10-25',
      tz: 'UTC',
      duration: 45,
    } as never);

    expect(s.availability.freeSlotsFor).toHaveBeenCalledWith(
      expect.objectContaining({ ownerId: OWNER, durations: [45], defaultDuration: 45 }),
      expect.anything(),
    );
  });
});

describe('voting', () => {
  const allYes = (poll: PollRecord) =>
    poll.options.map((option) => ({ optionId: option.id, choice: 'YES' as const }));

  it('creates the voter, emails their edit link, tells the owner and shows the link', async () => {
    const s = setup();
    const { token } = await created(s);

    const vote = await s.service.vote(
      token,
      { name: 'Sam', email: 'sam@example.test', choices: allYes(s.current()) },
      { bot: { formToken: 'x' }, ip: '203.0.113.9' },
    );

    expect(s.botGuard.check).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'asha', ip: '203.0.113.9' }),
    );
    expect(vote.editUrl).toMatch(new RegExp(`/p/${token}/v/[\\w-]{43}$`));
    expect(s.emails.at(-1)).toMatchObject({ kind: 'vote-receipt', link: vote.editUrl });
    expect(s.notifyVote).toHaveBeenCalledWith(expect.anything(), 'Sam');
  });

  it('answers 409 for an email already on the poll and emails a fresh link (never on screen)', async () => {
    const s = setup();
    const { token } = await created(s);
    s.polls.findVoterByEmail.mockResolvedValueOnce(voter());

    const refused = s.service.vote(
      token,
      { name: 'Sam', email: 'sam@example.test', choices: allYes(s.current()) },
      {},
    );

    await expect(refused).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(s.polls.rotateEditToken).toHaveBeenCalledWith('voter-1', expect.any(String));
    expect(s.emails.at(-1)).toMatchObject({ kind: 'vote-receipt', to: 'sam@example.test' });
    expect(s.polls.createVoterWithVotes).not.toHaveBeenCalled();
  });

  it('answers 409 when the same email wins a race to vote first', async () => {
    const s = setup();
    const { token } = await created(s);
    s.polls.createVoterWithVotes.mockRejectedValueOnce(new VoterExistsError());

    await expect(
      s.service.vote(token, { name: 'Sam', email: 's@x.test', choices: allYes(s.current()) }, {}),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('wants every option answered exactly once', async () => {
    const s = setup();
    const { token } = await created(s);
    const [first] = allYes(s.current());

    await expect(
      s.service.vote(token, { name: 'Sam', email: 's@x.test', choices: first ? [first] : [] }, {}),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it.each([
    ['after the deadline', { deadline: NOW - 1 }, 'POLL_CLOSED'],
    ['when the owner closed it', { status: 'CLOSED' as const }, 'POLL_CLOSED'],
    ['once a time was chosen', { status: 'FINALIZED' as const }, 'POLL_FINALIZED'],
  ])('refuses votes %s with 410', async (_label, change, code) => {
    const s = setup();
    const { token } = await created(s);
    s.setStored({ ...s.current(), ...change });

    await expect(
      s.service.vote(token, { name: 'Sam', email: 's@x.test', choices: allYes(s.current()) }, {}),
    ).rejects.toMatchObject({ status: 410, code });
  });

  it('replaces answers through the edit link, and 404s a link of another poll', async () => {
    const s = setup();
    const { token } = await created(s);
    s.polls.findVoterByEditTokenHash
      .mockResolvedValueOnce({ ...voter(), pollId: s.current().id })
      .mockResolvedValueOnce({ ...voter(), pollId: 'another-poll' });
    const choices = allYes(s.current()).map((item) => ({ ...item, choice: 'NO' as const }));

    const saved = await s.service.updateVote(token, 'edit-token', { choices });
    const foreign = s.service.updateVote(token, 'edit-token', { choices });

    expect(s.polls.replaceVotes).toHaveBeenCalledWith('voter-1', choices, NOW);
    expect(saved.choices).toEqual(choices);
    await expect(foreign).rejects.toMatchObject({ status: 404 });
  });

  it('shows names only when the owner allows it, and hides a cancelled poll', async () => {
    const s = setup();
    const { token } = await created(s, { showVoterNames: false });
    const [option] = s.current().options;
    s.setStored({
      ...s.current(),
      voters: [voter({ votes: [{ optionId: option?.id ?? '', choice: 'YES' }] })],
    });

    const view = await s.service.view(token);
    s.setStored({ ...s.current(), status: 'CANCELLED' });

    expect(view.options[0]?.counts.yes).toBe(1);
    expect(view.options[0]?.voters).toEqual([]);
    await expect(s.service.view(token)).rejects.toMatchObject({ status: 410 });
  });
});

describe('owner changes', () => {
  it('only moves the deadline later, and the holds follow', async () => {
    const s = setup();
    const { poll } = await created(s, { holdSlots: true });

    await expect(
      s.service.update(OWNER, poll.id, { deadline: '2026-10-15T12:00:00Z' }),
    ).rejects.toBeInstanceOf(ValidationError);
    await s.service.update(OWNER, poll.id, { deadline: '2026-10-17T12:00:00Z' });

    expect(s.holds.extendBySource).toHaveBeenCalledWith(
      OWNER,
      'POLL',
      poll.id,
      at('2026-10-17T12:00:00Z'),
    );
  });

  it('cancels: releases the holds and emails everyone on the poll', async () => {
    const s = setup();
    const { poll } = await created(s, {
      invitees: [{ name: 'Sam Lee', email: 'sam@example.test' }],
    });

    await s.service.cancel(OWNER, poll.id);

    expect(s.holds.releaseBySource).toHaveBeenCalledWith(OWNER, 'POLL', poll.id);
    expect(s.emails.at(-1)).toMatchObject({ kind: 'cancelled', to: 'sam@example.test' });
  });
});

describe('lifecycle jobs (Phase 11 M5)', () => {
  it('schedules on create, moves on a later deadline, and cancels with the poll', async () => {
    const s = setup();
    const { poll } = await created(s);

    await s.service.update(OWNER, poll.id, { deadline: '2026-10-17T12:00:00Z' });
    await s.service.cancel(OWNER, poll.id);

    expect(s.jobs.schedule.mock.calls).toEqual([
      [poll.id, at('2026-10-16T12:00:00Z')],
      [poll.id, at('2026-10-17T12:00:00Z')],
    ]);
    expect(s.jobs.cancel).toHaveBeenCalledWith(poll.id);
  });
});

describe('finalizing (Phase 11 M5)', () => {
  /** Ann: yes on opt-0; Ben: if needed; Cat: no. */
  function withVotes(s: ReturnType<typeof setup>) {
    const vote = (choice: 'YES' | 'IF_NEEDED' | 'NO') => [{ optionId: 'opt-0', choice }];
    s.setStored({
      ...s.current(),
      voters: [
        voter({ id: 'ann', name: 'Ann', email: 'ann@x.test', votes: vote('YES') }),
        voter({ id: 'ben', name: 'Ben', email: 'ben@x.test', votes: vote('IF_NEEDED') }),
        voter({ id: 'cat', name: 'Cat', email: 'cat@x.test', votes: vote('NO') }),
      ],
    });
  }

  it('books the option through the booking service: yes and if-needed voters attend (D5)', async () => {
    const s = setup();
    const { poll } = await created(s, { holdSlots: true });
    withVotes(s);

    const result = await s.service.finalize(OWNER, poll.id, { optionId: 'opt-0' });

    const command = s.bookings.createInternal.mock.calls[0]?.[0];
    expect(command).toMatchObject({
      ownerId: OWNER,
      eventTypeId: 'hidden-1',
      startUtc: at('2026-10-19T09:00:00Z'),
      durationMin: 60,
      invitee: { name: 'Ann', email: 'ann@x.test' },
      guests: [{ name: 'Ben', email: 'ben@x.test' }],
      idempotencyKey: `poll-finalize_${poll.id}`,
      consumeHold: { source: 'POLL', sourceId: poll.id, optionRef: 'opt-0' },
      pollId: poll.id,
    });
    expect(result.booking).toEqual({ uid: 'bk_poll' });
  });

  it('tells every voter who is not attending, once, and stops the lifecycle jobs', async () => {
    const s = setup();
    const { poll } = await created(s);
    withVotes(s);

    await s.service.finalize(OWNER, poll.id, { optionId: 'opt-0' });

    expect(s.emails.map((email) => [email.kind, email.to])).toEqual([['finalized', 'cat@x.test']]);
    expect(s.jobs.cancel).toHaveBeenCalledWith(poll.id);
  });

  it('takes the attendees the owner chose instead', async () => {
    const s = setup();
    const { poll } = await created(s);
    withVotes(s);

    await s.service.finalize(OWNER, poll.id, { optionId: 'opt-0', attendeeVoterIds: ['cat'] });

    expect(s.bookings.createInternal.mock.calls[0]?.[0]).toMatchObject({
      invitee: { email: 'cat@x.test' },
      guests: [],
    });
    expect(s.emails.map((email) => email.to).sort()).toEqual(['ann@x.test', 'ben@x.test']);
  });

  it('refuses a time already started (400), nobody to invite (400) and an unknown voter (400)', async () => {
    const s = setup();
    const { poll } = await created(s);
    withVotes(s);

    s.setStored({
      ...s.current(),
      options: s
        .current()
        .options.map((option, index) => (index === 1 ? { ...option, start: NOW - 1 } : option)),
    });

    await expect(s.service.finalize(OWNER, poll.id, { optionId: 'opt-1' })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(s.service.finalize(OWNER, poll.id, { optionId: 'opt-2' })).rejects.toBeInstanceOf(
      ValidationError,
    );
    await expect(
      s.service.finalize(OWNER, poll.id, { optionId: 'opt-0', attendeeVoterIds: ['nobody'] }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(s.bookings.createInternal).not.toHaveBeenCalled();
  });

  it('answers 409 for a finalized or cancelled poll, and allows a closed one', async () => {
    const s = setup();
    const { poll } = await created(s);
    withVotes(s);

    s.setStored({ ...s.current(), status: 'FINALIZED' });
    await expect(s.service.finalize(OWNER, poll.id, { optionId: 'opt-0' })).rejects.toMatchObject({
      status: 409,
      code: 'POLL_FINALIZED',
    });
    s.setStored({ ...s.current(), status: 'CANCELLED' });
    await expect(s.service.finalize(OWNER, poll.id, { optionId: 'opt-0' })).rejects.toMatchObject({
      status: 409,
    });
    s.setStored({ ...s.current(), status: 'CLOSED' });
    await expect(s.service.finalize(OWNER, poll.id, { optionId: 'opt-0' })).resolves.toBeDefined();
  });

  it('re-checks every option with the poll’s own holds aside', async () => {
    const outcomes: Record<string, string> = {};
    const s = setup({ outcomes });
    const { poll } = await created(s, { holdSlots: false });
    // Booked by someone else after the poll was created.
    outcomes['2026-10-19T11:00:00.000Z'] = 'taken';

    const availability = await s.service.availability(OWNER, poll.id);

    expect(availability).toEqual([
      { optionId: 'opt-0', free: true, reason: null },
      { optionId: 'opt-1', free: false, reason: 'taken' },
      { optionId: 'opt-2', free: true, reason: null },
    ]);
  });
});
