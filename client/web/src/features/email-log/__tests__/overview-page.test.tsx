import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { EmailAlertView, EmailStatsRow } from '@scheduler/shared';

import { API, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 13, 9) }));

/** Phase 10 M7: Email → Overview (last 7 UTC days) and the owner banner. */
const row = (key: string, counts: Partial<EmailStatsRow> = {}): EmailStatsRow => ({
  key,
  queued: 0,
  sent: 0,
  delivered: 0,
  deferred: 0,
  bounced: 0,
  complained: 0,
  opened: 0,
  clicked: 0,
  ...counts,
});

const days = [
  row('2026-10-12', { sent: 60, delivered: 57, bounced: 3, deferred: 4 }),
  row('2026-10-13', { sent: 40, delivered: 38, bounced: 1, complained: 1 }),
];
const providers = [
  row('gmail', { sent: 70, delivered: 68, bounced: 2 }),
  row('outlook', { sent: 30, delivered: 27, bounced: 2, complained: 1 }),
];

const critical: EmailAlertView = {
  id: 'a1',
  key: 'bounce_rate',
  severity: 'CRITICAL',
  title: 'Bounce rate is high',
  summary: '5 of 40 emails (12.5%) hard-bounced in the last 24 hours.',
  runbook: 'bounce-rate',
  openedAt: '2026-10-13T08:00:00.000Z',
  resolvedAt: null,
};

const statsRequests: URLSearchParams[] = [];

function serve(alerts: EmailAlertView[] = []) {
  statsRequests.length = 0;
  server.use(
    http.get(`${API}/email/stats`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      statsRequests.push(params);
      return HttpResponse.json(ok(params.get('groupBy') === 'provider' ? providers : days));
    }),
    http.get(`${API}/email/alerts`, () => HttpResponse.json(ok(alerts))),
  );
}

beforeEach(() => {
  serve();
});

describe('email overview', () => {
  it('asks for the last 7 UTC days', async () => {
    renderRoute('/app/email');
    await screen.findByRole('region', { name: 'Last 7 days' });

    expect(statsRequests[0]?.get('from')).toBe('2026-10-07');
    expect(statsRequests[0]?.get('to')).toBe('2026-10-13');
  });

  it('shows sent, delivery, bounce and complaint rates', async () => {
    renderRoute('/app/email');
    const tiles = await screen.findByRole('region', { name: 'Last 7 days' });

    expect(within(tiles).getByText('Sent').nextElementSibling).toHaveTextContent('100');
    expect(within(tiles).getByText('Delivered').nextElementSibling).toHaveTextContent('95.0%');
    expect(within(tiles).getByText('Bounce rate').nextElementSibling).toHaveTextContent('4.0%');
    expect(within(tiles).getByText('Complaint rate').nextElementSibling).toHaveTextContent('1.05%');
  });

  it('draws the daily chart with a legend and a described image', async () => {
    renderRoute('/app/email');
    const chart = await screen.findByRole('img', { name: /Emails per day/ });

    expect(chart).toHaveAccessibleName(
      expect.stringContaining('12 Oct: 57 delivered, 3 bounced or spam'),
    );
    const legend = screen.getByRole('list', { name: 'Legend' });
    expect(within(legend).getByText('Delivered')).toBeInTheDocument();
    expect(within(legend).getByText('Bounced or spam')).toBeInTheDocument();
  });

  it('offers the same numbers as a table', async () => {
    const { user } = renderRoute('/app/email');
    await screen.findByRole('img', { name: /Emails per day/ });

    await user.click(screen.getByRole('button', { name: 'Show as table' }));

    const table = screen.getByRole('table', { name: 'Emails per day' });
    const rows = within(table)
      .getAllByRole('row')
      .map((r) => r.textContent);
    expect(rows).toHaveLength(8);
    expect(rows[0]).toBe('Day (UTC)SentDeliveredRetriedBouncedSpam complaints');
    expect(rows[1]).toBe('7 Oct00000');
    expect(rows.slice(-2)).toEqual(['12 Oct6057430', '13 Oct4038011']);
  });

  it('lists providers', async () => {
    renderRoute('/app/email');
    const table = await screen.findByRole('table', { name: 'By provider' });

    expect(within(table).getByRole('row', { name: /Gmail/ })).toHaveTextContent('70');
    expect(within(table).getByRole('row', { name: /Outlook/ })).toHaveTextContent('90.0%');
  });

  it('lists open alerts with their runbook', async () => {
    serve([critical]);
    renderRoute('/app/email');
    const alerts = await screen.findByRole('region', { name: 'Alerts' });

    expect(within(alerts).getByText('Bounce rate is high')).toBeInTheDocument();
    expect(within(alerts).getByText(/hard-bounced/)).toBeInTheDocument();
    expect(within(alerts).getByText('Critical')).toBeInTheDocument();
    expect(within(alerts).getByText('docs/runbooks/alerts.md#bounce-rate')).toBeInTheDocument();
  });

  it('says when all is well', async () => {
    renderRoute('/app/email');

    expect(await screen.findByText('No delivery problems right now.')).toBeInTheDocument();
  });

  it('has no accessibility violations', async () => {
    serve([critical]);
    const { container } = renderRoute('/app/email');
    await screen.findByRole('img', { name: /Emails per day/ });

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('owner banner', () => {
  it('shows a critical alert on every owner page, linking to the overview', async () => {
    serve([critical]);
    renderRoute('/app');

    const banner = await screen.findByRole('alert', { name: /Email delivery problem/ });
    expect(banner).toHaveTextContent('Bounce rate is high');
    expect(within(banner).getByRole('link', { name: 'Open email overview' })).toHaveAttribute(
      'href',
      '/app/email',
    );
  });

  it('stays quiet for warnings only', async () => {
    serve([{ ...critical, severity: 'WARNING' }]);
    renderRoute('/app');
    await screen.findByRole('navigation', { name: 'Owner navigation' });

    expect(screen.queryByRole('alert', { name: /Email delivery problem/ })).not.toBeInTheDocument();
  });
});
