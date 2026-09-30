import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import type { EventTypeView, Location } from '@scheduler/shared';

import {
  API,
  defaultSettings,
  eventTypeFixture,
  failure,
  noIntegrations,
  ok,
} from '../../../../../test/fixtures.ts';
import { renderRoute } from '../../../../../test/render.tsx';
import { server } from '../../../../../test/server.ts';

const SCHEDULE = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Working hours',
  timeZone: 'UTC',
  isDefault: true,
  ruleCount: 5,
  usedBy: 1,
  createdAt: '2026-09-01T10:00:00.000Z',
  updatedAt: '2026-09-01T10:00:00.000Z',
};

function open({ locations = [] as Location[], integrations = noIntegrations } = {}) {
  const eventType = eventTypeFixture({ title: 'Intro', locations });
  const patches: Partial<EventTypeView>[] = [];
  server.use(
    http.get(`${API}/event-types/${eventType.id}`, () =>
      HttpResponse.json(ok({ ...eventType, settings: defaultSettings })),
    ),
    http.get(`${API}/schedules`, () => HttpResponse.json(ok([SCHEDULE]))),
    http.get(`${API}/integrations`, () => HttpResponse.json(ok(integrations))),
    http.put(`${API}/event-types/${eventType.id}/settings`, async ({ request }) =>
      HttpResponse.json(ok(await request.json())),
    ),
    http.patch(`${API}/event-types/${eventType.id}`, async ({ request }) => {
      const body = (await request.json()) as Partial<EventTypeView>;
      patches.push(body);
      return HttpResponse.json(ok({ ...eventType, ...body }));
    }),
  );
  const view = renderRoute(`/app/event-types/${eventType.id}`);
  return { ...view, eventType, patches };
}

async function add(user: ReturnType<typeof open>['user'], kind: string) {
  await user.click(await screen.findByRole('button', { name: 'Add location' }));
  await user.click(await screen.findByRole('menuitem', { name: kind }));
}

const save = () => screen.getByRole('button', { name: 'Save' });

describe('location editor', () => {
  it('adds an in-person location and saves it', async () => {
    const { user, patches } = open();
    await add(user, 'In person');

    await user.type(screen.getByLabelText('Address'), '221B Baker Street');
    expect(screen.getByText('221B Baker Street')).toBeInTheDocument();
    await user.click(save());

    await waitFor(() => {
      expect(patches).toEqual([
        { locations: [{ kind: 'in_person', address: '221B Baker Street' }] },
      ]);
    });
  });

  it.each([
    [
      'Custom link',
      'Meeting link',
      'http://zoom.us/j/1',
      'Use a full https:// link to a public website',
    ],
    [
      'Invitee calls you',
      'Your phone number',
      '12345',
      'Use an international number, like +44 20 7946 0958',
    ],
  ])('%s: shows the schema message on the field', async (kind, label, value, message) => {
    const { user, patches } = open();
    await add(user, kind);

    await user.type(screen.getByLabelText(label), value);
    await user.click(save());

    await waitFor(() => {
      expect(screen.getByLabelText(label)).toHaveAccessibleDescription(message);
    });
    expect(patches).toEqual([]);
  });

  it('disables Google Meet until Google Calendar is connected with a destination', async () => {
    const { user } = open();

    await user.click(await screen.findByRole('button', { name: 'Add location' }));

    expect(await screen.findByRole('menuitem', { name: /Google Meet/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByText('Connect Google Calendar first')).toBeInTheDocument();
  });

  it('offers Google Meet once connected, and only once', async () => {
    const { user, patches } = open({ integrations: { ...noIntegrations, meetReady: true } });
    await add(user, 'Google Meet');

    expect(screen.getByText('Link will be sent shortly')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add location' }));
    expect(await screen.findByRole('menuitem', { name: /Google Meet/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.keyboard('{Escape}');
    await user.click(save());

    await waitFor(() => {
      expect(patches).toEqual([{ locations: [{ kind: 'google_meet' }] }]);
    });
  });

  it('reorders with the keyboard and removes', async () => {
    const { user, patches } = open({
      locations: [
        { kind: 'phone_host_calls' },
        { kind: 'in_person', address: 'Office' },
        { kind: 'ask_invitee' },
      ],
    });
    const up = await screen.findByRole('button', { name: 'Move In person up' });

    up.focus();
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('button', { name: 'Remove Ask the invitee' }));
    await user.click(save());

    await waitFor(() => {
      expect(patches).toEqual([
        { locations: [{ kind: 'in_person', address: 'Office' }, { kind: 'phone_host_calls' }] },
      ]);
    });
    expect(screen.getByRole('button', { name: 'Move In person up' })).toBeDisabled();
  });

  it('shows GOOGLE_NOT_CONNECTED from the server on the locations', async () => {
    const { user, eventType } = open({ integrations: { ...noIntegrations, meetReady: true } });
    const message =
      'Connect Google Calendar and choose a booking calendar before adding Google Meet';
    server.use(
      http.patch(`${API}/event-types/${eventType.id}`, () =>
        HttpResponse.json(
          failure('GOOGLE_NOT_CONNECTED', message, {
            field: 'locations',
            body: {
              formErrors: [],
              fieldErrors: { locations: [message] },
              issues: [{ path: ['locations'], message }],
            },
          }),
          { status: 400 },
        ),
      ),
    );
    await add(user, 'Google Meet');

    await user.click(save());

    const group = await screen.findByRole('group', { name: 'Locations' });
    expect(await within(group).findByText(message)).toBeInTheDocument();
  });

  it('has no axe violations with every kind of location', async () => {
    const { container } = open({
      locations: [
        { kind: 'in_person', address: 'Office', notes: 'Ring twice' },
        { kind: 'phone_host_calls' },
        { kind: 'phone_invitee_calls', phoneNumber: '+442079460958' },
        { kind: 'custom_link', url: 'https://zoom.us/j/1', label: 'Zoom' },
        { kind: 'ask_invitee', prompt: 'Where?' },
      ],
    });
    await screen.findByRole('group', { name: 'Locations' });

    expect((await axe(container)).violations).toEqual([]);
  });
});
