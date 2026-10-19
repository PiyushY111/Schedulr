import { describe, expect, it, vi } from 'vitest';

import type { OwnerBookingsQuery } from '@scheduler/shared';

import type { OwnerBookingRow } from '../../owner.repository';
import { createBookingExport, EXPORT_PAGE_SIZE } from '../export.service';
import type { ExportRepository } from '../export.service';

const HOST = '11111111-1111-4111-8111-111111111111';
const NOW = Date.UTC(2026, 9, 6, 12);

const row = (index: number, overrides: Partial<OwnerBookingRow> = {}): OwnerBookingRow => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  uid: `uid-${String(index)}`,
  icsUid: 'ics',
  icsSequence: 0,
  version: 1,
  status: 'CONFIRMED',
  start: Date.UTC(2026, 9, 7, 4, 30),
  end: Date.UTC(2026, 9, 7, 5, 0),
  durationMin: 30,
  title: 'Intro',
  eventTypeId: 'evt-1',
  hostId: HOST,
  hostIds: [HOST],
  eventKind: 'ONE_ON_ONE',
  hostName: 'Jane',
  username: 'jane',
  eventSlug: 'intro',
  inviteeTimeZone: 'Europe/London',
  location: { location: { kind: 'in_person', address: '1 Main St' }, inviteePhone: null },
  meetingUrl: null,
  externalEventId: null,
  rescheduleCount: 0,
  rescheduledFromId: null,
  singleUseLinkId: null,
  cancelReason: null,
  cancelledBy: null,
  cancelledAt: null,
  seatLimit: null,
  seatsTaken: 0,
  seriesId: null,
  occurrenceIndex: null,
  recurrenceId: null,
  createdAt: Date.UTC(2026, 9, 1, 9),
  attendees: [
    {
      id: 'a1',
      name: 'Sam Lee',
      email: 'sam@example.test',
      isGuest: false,
      timeZone: null,
      noShow: false,
      status: 'CONFIRMED' as const,
      rescheduleCount: 0,
    },
    {
      id: 'a2',
      name: 'g',
      email: 'g@example.test',
      isGuest: true,
      timeZone: null,
      noShow: false,
      status: 'CONFIRMED' as const,
      rescheduleCount: 0,
    },
  ],
  answers: [{ questionId: 'q1', value: 'Acme, Inc.', labelSnapshot: 'Company', attendeeId: null }],
  ownerNotes: null,
  emailIssue: null,
  attention: null,
  ...overrides,
});

function repository(total: number): ExportRepository {
  const rows = Array.from({ length: total }, (_, index) => row(index));
  return {
    ownerTimeZone: vi.fn(() => Promise.resolve('Asia/Kolkata')),
    questionsFor: vi.fn(() => Promise.resolve([{ id: 'q1', label: 'Company' }])),
    page: vi.fn((_tab, _filter, cursor: { id: string } | undefined, limit: number) => {
      const from = cursor === undefined ? 0 : rows.findIndex((r) => r.id === cursor.id) + 1;
      return Promise.resolve(rows.slice(from, from + limit + 1));
    }),
  };
}

const query: OwnerBookingsQuery = { tab: 'upcoming', limit: 25, eventTypeId: 'evt-1' };

async function collect(stream: AsyncIterable<string>) {
  let out = '';
  for await (const chunk of stream) out += chunk;
  return out;
}

describe('booking CSV export', () => {
  it('starts with the BOM and a header with one column per question', async () => {
    const exporter = createBookingExport({ repository: repository(1), clock: { now: () => NOW } });

    const csv = await collect(exporter(HOST, query));

    const [header, first] = csv.split('\r\n');
    expect(csv.startsWith('﻿')).toBe(true);
    expect(header).toBe(
      '﻿Booking ID,Status,Event,Start,End,Time zone,Invitee,Email,Guests,Location,Meeting URL,Created at,Cancel reason,No-show,Company',
    );
    expect(first).toBe(
      'uid-0,CONFIRMED,Intro,2026-10-07 10:00,2026-10-07 10:30,Asia/Kolkata,Sam Lee,sam@example.test,g@example.test,1 Main St,,2026-10-01 14:30,,,"Acme, Inc."',
    );
  });

  it('escapes formula injection in invitee data', async () => {
    const repo = repository(0);
    vi.mocked(repo.page).mockResolvedValueOnce([
      row(1, {
        attendees: [
          {
            id: 'a',
            name: '=HYPERLINK("x")',
            email: 'e@x.test',
            isGuest: false,
            timeZone: null,
            noShow: true,
            status: 'CONFIRMED' as const,
            rescheduleCount: 0,
          },
        ],
      }),
    ]);
    const exporter = createBookingExport({ repository: repo, clock: { now: () => NOW } });

    const csv = await collect(exporter(HOST, query));

    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('streams 5 000 rows in pages of 500 without loading them all at once', async () => {
    const repo = repository(5000);
    const exporter = createBookingExport({ repository: repo, clock: { now: () => NOW } });

    const csv = await collect(exporter(HOST, query));

    expect(csv.split('\r\n').filter((line) => line !== '')).toHaveLength(5001);
    expect(EXPORT_PAGE_SIZE).toBe(500);
    expect(repo.page).toHaveBeenCalledTimes(10);
    for (const call of vi.mocked(repo.page).mock.calls) expect(call[3]).toBe(500);
  });

  it('uses the same filters as the bookings list', async () => {
    const repo = repository(0);
    const exporter = createBookingExport({ repository: repo, clock: { now: () => NOW } });

    await collect(exporter(HOST, { ...query, q: 'sam', from: '2026-10-01', to: '2026-10-31' }));

    expect(repo.page).toHaveBeenCalledWith(
      'upcoming',
      expect.objectContaining({
        hostId: HOST,
        eventTypeId: 'evt-1',
        q: 'sam',
        now: NOW,
        range: { start: Date.UTC(2026, 8, 30, 18, 30), end: Date.UTC(2026, 9, 31, 18, 30) },
      }),
      undefined,
      500,
    );
    expect(repo.questionsFor).toHaveBeenCalledWith(HOST, 'evt-1');
  });

  it('stops paging when the client goes away', async () => {
    const repo = repository(5000);
    const exporter = createBookingExport({ repository: repo, clock: { now: () => NOW } });
    const controller = new AbortController();

    let chunks = 0;
    for await (const _chunk of exporter(HOST, query, controller.signal)) {
      chunks += 1;
      if (chunks === 2) controller.abort();
    }

    expect(repo.page).toHaveBeenCalledTimes(1);
  });
});
