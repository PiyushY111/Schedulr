import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import { DEFAULT_WARMUP_SCHEDULE } from '@scheduler/shared';
import type {
  DmarcSummaryView,
  DomainChecksView,
  DomainRecordView,
  EmailDomainView,
  WarmupView,
} from '@scheduler/shared';

import { API, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 10 M10: Email → Domain. */
const PATH = '/app/email/domain';
const ID = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const DKIM_VALUE = `v=DKIM1; k=rsa; p=${'Q'.repeat(300)}`;

const domain: EmailDomainView = {
  id: ID,
  domain: 'example.com',
  returnPathDomain: 'bounce.example.com',
  isDefault: true,
  checkedAt: '2026-10-13T05:00:00Z',
  mtaSts: { mode: 'testing', policyId: null, mx: [] },
  dkimKeys: [
    {
      id: 'k1',
      selector: 's2026a',
      status: 'ACTIVE',
      activatedAt: '2026-07-01T00:00:00Z',
      retireAfter: null,
      retiredAt: null,
    },
  ],
};

const records: DomainRecordView[] = [
  {
    purpose: 'SPF for the From domain',
    name: 'example.com',
    type: 'TXT',
    value: 'v=spf1 ip4:203.0.113.10 -all',
    strings: ['v=spf1 ip4:203.0.113.10 -all'],
  },
  {
    purpose: 'DKIM (RSA-2048)',
    name: 's2026a._domainkey.example.com',
    type: 'TXT',
    value: DKIM_VALUE,
    strings: [DKIM_VALUE.slice(0, 255), DKIM_VALUE.slice(255)],
  },
  {
    purpose: 'DMARC',
    name: '_dmarc.example.com',
    type: 'TXT',
    value: 'v=DMARC1; p=none',
    strings: ['v=DMARC1; p=none'],
  },
];

const checks: DomainChecksView = {
  checkedAt: '2026-10-13T05:00:00Z',
  checks: [
    { name: 'spf', status: 'pass', detail: 'v=spf1 ip4:203.0.113.10 -all' },
    { name: 'dkim', status: 'fail', detail: 'no DKIM key at s2026a._domainkey.example.com' },
    { name: 'dmarc', status: 'warn', detail: 'no rua=' },
    { name: 'ptr', status: 'pass', detail: '203.0.113.10 ⇄ mail.example.com' },
    {
      name: 'blocklist:bl.spamcop.net',
      status: 'fail',
      detail: '203.0.113.10 listed: listed (127.0.0.2). Delist: https://www.spamcop.net/bl.shtml',
    },
    { name: 'blocklist:zen.spamhaus.org', status: 'warn', detail: '203.0.113.10: query refused' },
  ],
};

const dmarc: DmarcSummaryView = {
  days: 30,
  messages: 140,
  dkimPassRate: 100 / 140,
  spfPassRate: 100 / 140,
  oursPassRate: 1,
  sources: [
    { ip: '203.0.113.10', messages: 100, dkimPass: 100, spfPass: 100, ours: true, spoofing: false },
    { ip: '198.51.100.66', messages: 40, dkimPass: 0, spfPass: 0, ours: false, spoofing: true },
  ],
  reports: [
    {
      id: 'r1',
      orgName: 'google.com',
      reportId: '1',
      beginAt: '2026-10-12T00:00:00Z',
      endAt: '2026-10-12T23:59:59Z',
      messages: 140,
    },
  ],
};

const warmup: WarmupView = {
  startedAt: '2026-10-11T09:00:00Z',
  day: 3,
  unlimitedFromDay: 28,
  cap: 200,
  nonTransactionalCap: 160,
  usage: [
    { group: 'gmail', sent: 150 },
    { group: 'outlook', sent: 0 },
    { group: 'yahoo', sent: 0 },
    { group: 'apple', sent: 0 },
    { group: 'other', sent: 12 },
  ],
  schedule: DEFAULT_WARMUP_SCHEDULE,
  isDefaultSchedule: true,
};

const saved: { path: string; body: unknown }[] = [];

function serve({ domains = [domain], recordsError = false } = {}) {
  saved.length = 0;
  server.use(
    http.get(`${API}/email/domains`, () => HttpResponse.json(ok(domains))),
    http.get(`${API}/email/domains/:id/records`, () =>
      recordsError
        ? HttpResponse.json(failure('CONFLICT', 'MAILER_PUBLIC_IP is not set on the API'), {
            status: 409,
          })
        : HttpResponse.json(ok(records)),
    ),
    http.get(`${API}/email/domains/:id/checks`, () => HttpResponse.json(ok(checks))),
    http.get(`${API}/email/domains/:id/dmarc`, () => HttpResponse.json(ok(dmarc))),
    http.get(`${API}/email/domains/:id/warmup`, () => HttpResponse.json(ok(warmup))),
    http.post(`${API}/email/domains/:id/checks`, () =>
      HttpResponse.json(ok({ queued: true }), { status: 202 }),
    ),
    http.post(`${API}/email/domains/:id/dkim/rotate`, () =>
      HttpResponse.json(
        ok({
          selector: 's202610',
          record: {
            purpose: 'DKIM',
            name: 's202610._domainkey.example.com',
            type: 'TXT',
            value: 'v=DKIM1; k=rsa; p=NEW',
          },
        }),
        { status: 201 },
      ),
    ),
    http.put(`${API}/email/domains/:id/warmup`, async ({ request }) => {
      saved.push({ path: 'warmup', body: await request.json() });
      return HttpResponse.json(ok(warmup));
    }),
  );
}

beforeEach(() => {
  serve();
});

describe('Email domain page (Phase 10 M10)', () => {
  it('lists the records with a copy button per value and a status in words', async () => {
    const { user } = renderRoute(PATH);
    const table = await screen.findByRole('table', { name: 'DNS records for example.com' });
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    await user.click(
      within(table).getByRole('button', {
        name: 'Copy TXT value for s2026a._domainkey.example.com',
      }),
    );

    expect(writeText).toHaveBeenCalledWith(DKIM_VALUE);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('cell').at(-1)?.textContent.trim())).toEqual([
      'Pass',
      'Fail',
      'Warning',
    ]);
    // A long DKIM value is shown as its ≤ 255-character strings.
    const [, dkimRow] = rows;
    if (dkimRow === undefined) throw new Error('no DKIM row');
    expect(within(dkimRow).getAllByText(/^"Q*"$|^"v=DKIM1/)).toHaveLength(2);
  });

  it('queues a re-check', async () => {
    const { user } = renderRoute(PATH);

    await user.click(await screen.findByRole('button', { name: /Re-check now/ }));

    expect(await screen.findByText(/Re-check queued/)).toBeInTheDocument();
  });

  it('explains what is missing when the API cannot print the records', async () => {
    serve({ recordsError: true });
    renderRoute(PATH);

    expect(await screen.findByText(/MAILER_PUBLIC_IP is not set/)).toBeInTheDocument();
  });

  it('shows blocklist results with a delisting link only for real listings', async () => {
    renderRoute(PATH);
    const table = await screen.findByRole('table', { name: 'Blocklist results' });

    expect(within(table).getByRole('link', { name: 'Request delisting' })).toHaveAttribute(
      'href',
      'https://www.spamcop.net/bl.shtml',
    );
    expect(within(table).getAllByRole('link')).toHaveLength(1);
  });

  it('summarizes DMARC and flags unknown senders that fail', async () => {
    renderRoute(PATH);
    const sources = await screen.findByRole('table', { name: 'Volume by source IP' });

    expect(within(sources).getByText('Our mailer')).toBeInTheDocument();
    expect(within(sources).getByText('Unknown sender, failing')).toBeInTheDocument();
    expect(screen.getByText('100.0 %')).toBeInTheDocument();
  });

  it('shows warm-up day and usage per provider as progress bars', async () => {
    renderRoute(PATH);

    expect(
      await screen.findByText(/Day 3 of 27: up to 200 emails per provider/),
    ).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Gmail: sent today' })).toHaveAttribute(
      'aria-valuenow',
      '150',
    );
  });

  it('refuses a schedule that goes down before saving, and saves a valid one', async () => {
    const { user } = renderRoute(PATH);
    await user.click(await screen.findByText('Edit schedule (advanced)'));
    const editor = screen.getByLabelText(/Daily cap per provider/);

    await user.clear(editor);
    await user.click(editor);
    await user.paste('{"steps":[{"day":1,"cap":100},{"day":2,"cap":50}],"unlimitedFromDay":5}');
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Caps must not go down');
    expect(saved).toEqual([]);

    await user.clear(editor);
    await user.paste('{"steps":[{"day":1,"cap":50},{"day":2,"cap":100}],"unlimitedFromDay":5}');
    await user.click(screen.getByRole('button', { name: 'Save schedule' }));
    await waitFor(() => {
      expect(saved).toEqual([
        {
          path: 'warmup',
          body: {
            schedule: {
              steps: [
                { day: 1, cap: 50 },
                { day: 2, cap: 100 },
              ],
              unlimitedFromDay: 5,
            },
          },
        },
      ]);
    });
  });

  it('starts a DKIM rotation and shows the record to publish', async () => {
    const { user } = renderRoute(PATH);

    await user.click(await screen.findByRole('button', { name: 'Rotate key' }));

    expect(
      await screen.findByText(/s202610._domainkey.example.com TXT v=DKIM1; k=rsa; p=NEW/),
    ).toBeInTheDocument();
  });

  it('explains how to add a domain when there is none', async () => {
    serve({ domains: [] });
    renderRoute(PATH);

    expect(await screen.findByText(/No sending domain yet/)).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    const { container } = renderRoute(PATH);
    await screen.findByRole('table', { name: 'Volume by source IP' });
    await screen.findByRole('table', { name: 'DNS records for example.com' });

    expect((await axe(container)).violations).toEqual([]);
  });
});
