import { describe, expect, it } from 'vitest';

import {
  bestOptionIdOf,
  pollCreateSchema,
  pollFinalizeSchema,
  pollScoreOf,
  pollUpdateSchema,
  voteCreateSchema,
} from '../index';

const OPTION = (day: number) => ({ startUtc: `2026-10-${String(day)}T09:00:00Z` });

const VALID = {
  title: ' Quarterly planning ',
  durationMin: 60,
  location: null,
  timeZone: 'Asia/Kolkata',
  deadline: '2026-10-16T12:00:00Z',
  options: [19, 20, 21].map(OPTION),
};

describe('pollCreateSchema (Phase 11 M4)', () => {
  it('trims the title and defaults holds off, names on and no invitees', () => {
    expect(pollCreateSchema.parse(VALID)).toMatchObject({
      title: 'Quarterly planning',
      holdSlots: false,
      showVoterNames: true,
      invitees: [],
    });
  });

  it.each([
    ['fewer than 3 times', { options: [19, 20].map(OPTION) }],
    ['more than 10 times', { options: Array.from({ length: 11 }, (_, i) => OPTION(10 + i)) }],
    ['an unknown zone', { timeZone: 'Mars/Olympus' }],
    ['a malformed deadline', { deadline: 'Friday' }],
    ['an invitee without an email', { invitees: [{ name: 'Sam', email: 'nope' }] }],
  ])('refuses %s', (_label, change) => {
    expect(pollCreateSchema.safeParse({ ...VALID, ...change }).success).toBe(false);
  });
});

describe('pollUpdateSchema', () => {
  it('needs at least one change and never takes options', () => {
    expect(pollUpdateSchema.safeParse({}).success).toBe(false);
    expect(pollUpdateSchema.safeParse({ options: [OPTION(19)] }).success).toBe(false);
    expect(pollUpdateSchema.safeParse({ title: 'New' }).success).toBe(true);
  });
});

describe('voteCreateSchema', () => {
  it('takes a name, an email and at least one choice', () => {
    const choices = [{ optionId: '6f1c0d1e-4b8a-4c51-9f0e-3f3c2a1b0c9d', choice: 'IF_NEEDED' }];

    expect(voteCreateSchema.safeParse({ name: 'Sam', email: 'sam@x.test', choices }).success).toBe(
      true,
    );
    expect(
      voteCreateSchema.safeParse({ name: 'Sam', email: 'sam@x.test', choices: [] }).success,
    ).toBe(false);
    expect(
      voteCreateSchema.safeParse({
        name: 'Sam',
        email: 'sam@x.test',
        choices: [{ ...choices[0], choice: 'MAYBE' }],
      }).success,
    ).toBe(false);
  });
});

describe('finalizing (Phase 11 M5)', () => {
  const option = (id: string, startUtc: string, yes: number, ifNeeded: number) => ({
    id,
    startUtc,
    endUtc: startUtc,
    position: 0,
    counts: { yes, ifNeeded, no: 0 },
  });

  it('scores yes twice and if-needed once', () => {
    expect(pollScoreOf({ yes: 2, ifNeeded: 3, no: 5 })).toBe(7);
  });

  it('picks the best option, ties going to the earliest', () => {
    const options = [
      option('late', '2026-10-21T09:00:00Z', 2, 0),
      option('early', '2026-10-19T09:00:00Z', 1, 2),
      option('weak', '2026-10-18T09:00:00Z', 0, 1),
    ];

    expect(bestOptionIdOf(options)).toBe('early');
    expect(bestOptionIdOf([])).toBeNull();
  });

  it('takes an option and optional attendees', () => {
    const optionId = '6f1c0d1e-4b8a-4c51-9f0e-3f3c2a1b0c9d';

    expect(pollFinalizeSchema.safeParse({ optionId }).success).toBe(true);
    expect(pollFinalizeSchema.safeParse({ optionId, attendeeVoterIds: [] }).success).toBe(false);
    expect(pollFinalizeSchema.safeParse({ optionId: 'x' }).success).toBe(false);
  });
});
