import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import type { EventHosts, TeamOverview } from '@scheduler/shared';

import {
  API,
  coHost,
  defaultSettings,
  eventTypeFixture,
  ok,
  owner,
} from '../../../../test/fixtures.ts';
import { renderRoute } from '../../../../test/render.tsx';
import { server } from '../../../../test/server.ts';

const eventType = eventTypeFixture({ title: 'Panel', slug: 'panel' });
const member = (user: typeof owner) => ({
  id: user.id,
  name: user.name,
  email: user.email,
  avatarUrl: null,
  role: user.role,
  joinedAt: '2026-10-01T00:00:00.000Z',
});

function serve(hosts: EventHosts, team: TeamOverview) {
  const saved: unknown[] = [];
  server.use(
    http.get(`${API}/event-types/${eventType.id}`, () =>
      HttpResponse.json(ok({ ...eventType, settings: defaultSettings })),
    ),
    http.get(`${API}/schedules`, () => HttpResponse.json(ok([]))),
    http.get(`${API}/event-types/${eventType.id}/hosts`, () => HttpResponse.json(ok({ hosts }))),
    http.get(`${API}/team`, () => HttpResponse.json(ok({ team }))),
    http.put(`${API}/event-types/${eventType.id}/hosts`, async ({ request }) => {
      const body = (await request.json()) as { kind: EventHosts['kind'] };
      saved.push(body);
      return HttpResponse.json(ok({ hosts: { kind: body.kind, hosts: [] } }));
    }),
  );
  return saved;
}

const TEAM: TeamOverview = { members: [member(owner), member(coHost)], invites: [] };

describe('event editor: Hosts tab (Phase 13 M2)', () => {
  it('makes the event collective with the owner and a co-host', async () => {
    const saved = serve({ kind: 'ONE_ON_ONE', hosts: [] }, TEAM);
    const { user } = renderRoute(`/app/event-types/${eventType.id}?tab=hosts`);

    await user.click(await screen.findByRole('radio', { name: /Collective/ }));
    const hosts = screen.getByRole('group', { name: 'Hosts' });
    expect(screen.getByRole('button', { name: 'Save hosts' })).toBeDisabled();
    await user.click(within(hosts).getByRole('checkbox', { name: /Jane Doe/ }));
    await user.click(within(hosts).getByRole('checkbox', { name: /Sam Lee/ }));
    await user.click(screen.getByRole('button', { name: 'Save hosts' }));

    await waitFor(() => {
      expect(saved).toEqual([
        { kind: 'COLLECTIVE', hosts: [{ userId: owner.id }, { userId: coHost.id }] },
      ]);
    });
  });

  it('saves round robin with each host priority and weight (Phase 13 M3)', async () => {
    const saved = serve({ kind: 'ONE_ON_ONE', hosts: [] }, TEAM);
    const { user } = renderRoute(`/app/event-types/${eventType.id}?tab=hosts`);

    await user.click(await screen.findByRole('radio', { name: /Round robin/ }));
    const hosts = screen.getByRole('group', { name: 'Hosts' });
    await user.click(within(hosts).getByRole('checkbox', { name: /Jane Doe/ }));
    await user.click(within(hosts).getByRole('checkbox', { name: /Sam Lee/ }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Priority of Sam Lee' }), 'High');
    const weight = screen.getByRole('spinbutton', { name: 'Weight of Jane Doe' });
    await user.clear(weight);
    await user.type(weight, '50');
    await user.click(screen.getByRole('button', { name: 'Save hosts' }));

    await waitFor(() => {
      expect(saved).toEqual([
        {
          kind: 'ROUND_ROBIN',
          hosts: [
            { userId: owner.id, priority: 2, weight: 50 },
            { userId: coHost.id, priority: 3, weight: 100 },
          ],
        },
      ]);
    });
  });

  it('asks the owner to invite co-hosts first when the team is just them', async () => {
    serve({ kind: 'ONE_ON_ONE', hosts: [] }, { members: [member(owner)], invites: [] });

    renderRoute(`/app/event-types/${eventType.id}?tab=hosts`);

    expect(await screen.findByRole('link', { name: 'Invite co-hosts' })).toHaveAttribute(
      'href',
      '/app/settings/team',
    );
  });

  it('blocks hosts on an event with group seats', async () => {
    serve({ kind: 'GROUP', hosts: [] }, TEAM);

    renderRoute(`/app/event-types/${eventType.id}?tab=hosts`);

    expect(await screen.findByText(/Turn seats off/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save hosts' })).toBeDisabled();
  });
});
