import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { EventTypeView } from '@scheduler/shared';

import { API, defaultSettings, eventTypeFixture, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

const PATH = '/app/event-types';

function serve(items: EventTypeView[]) {
  server.use(http.get(`${API}/event-types`, () => HttpResponse.json(ok(items))));
}

/** Scoped to the list: toasts are list items too. */
const cards = () =>
  within(screen.getByRole('list', { name: 'Event types' })).getAllByRole('listitem');
const cardTitles = () => cards().map((item) => within(item).getByRole('heading').textContent);

describe('event types list', () => {
  it('renders the event types in position order', async () => {
    serve([
      eventTypeFixture({ title: 'Intro', position: 0, durations: [15, 30], defaultDuration: 15 }),
      eventTypeFixture({ title: 'Deep dive', position: 1, active: false, visibility: 'SECRET' }),
    ]);
    renderRoute(PATH);

    expect(await screen.findByRole('heading', { name: 'Intro' })).toBeInTheDocument();
    expect(cardTitles()).toEqual(['Intro', 'Deep dive']);
    const [, deepDive] = cards();
    if (deepDive === undefined) throw new Error('expected two cards');
    expect(within(deepDive).getByText('Off')).toBeInTheDocument();
    expect(within(deepDive).getByText('Secret')).toBeInTheDocument();
    expect(screen.getByText('15 or 30 min')).toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    serve([]);
    renderRoute(PATH);

    expect(await screen.findByText('Create your first event type')).toBeInTheDocument();
  });

  it('is reachable from the owner navigation', async () => {
    serve([]);
    const { user, router } = renderRoute('/app');

    const [navLink] = await screen.findAllByRole('link', { name: 'Event types' });
    if (navLink === undefined) throw new Error('expected an Event types link');
    await user.click(navLink);

    expect(router.state.location.pathname).toBe('/app/event-types');
    expect(screen.getAllByRole('link', { name: 'Availability' }).length).toBeGreaterThan(0);
  });
});

describe('create dialog', () => {
  it('validates with the shared schema', async () => {
    serve([]);
    const { user } = renderRoute(PATH);
    await user.click(await screen.findByRole('button', { name: 'New event type' }));

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Create' }));

    expect(await screen.findByText('Add a title')).toBeInTheDocument();
  });

  it('previews the slug and fills in the suggestion on 409 SLUG_TAKEN', async () => {
    serve([]);
    const bodies: unknown[] = [];
    server.use(
      http.post(`${API}/event-types`, async ({ request }) => {
        const body = (await request.json()) as { slug?: string };
        bodies.push(body);
        if (body.slug === 'intro-call') {
          return HttpResponse.json(
            failure('SLUG_TAKEN', 'This link is already used', { suggestion: 'intro-call-2' }),
            {
              status: 409,
            },
          );
        }
        return HttpResponse.json(
          ok({
            ...eventTypeFixture({ title: 'Intro call', slug: 'intro-call-2' }),
            settings: defaultSettings,
          }),
          {
            status: 201,
          },
        );
      }),
    );
    const { user, router } = renderRoute(PATH);
    await user.click(await screen.findByRole('button', { name: 'New event type' }));
    const dialog = screen.getByRole('dialog');

    await user.type(within(dialog).getByLabelText('Title'), 'Intro Call!');
    await user.click(within(dialog).getByRole('button', { name: '45 min' }));
    expect(within(dialog).getByText('…/jane/intro-call')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    expect(await within(dialog).findByText('This link is already used')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Link')).toHaveValue('intro-call-2');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toMatch(/^\/app\/event-types\/[\w-]+$/);
    });
    expect(bodies[0]).toMatchObject({
      title: 'Intro Call!',
      slug: 'intro-call',
      durations: [30, 45],
      defaultDuration: 30,
    });
    expect(bodies[1]).toMatchObject({ slug: 'intro-call-2' });
  });
});

describe('active switch', () => {
  it('flips at once, then rolls back with a toast when the server fails', async () => {
    const intro = eventTypeFixture({ title: 'Intro' });
    serve([intro]);
    let release: () => void = () => undefined;
    server.use(
      http.patch(`${API}/event-types/${intro.id}/active`, async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return HttpResponse.json(failure('INTERNAL', 'Boom'), { status: 500 });
      }),
    );
    const { user } = renderRoute(PATH);
    const toggle = await screen.findByRole('switch', { name: 'Intro is on' });

    await user.click(toggle);
    expect(screen.getByRole('switch', { name: /Intro is/ })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    release();

    expect(
      await screen.findByText('Could not update Intro. Please try again.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /Intro is/ })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });
});

describe('copy link', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes the booking URL to the clipboard and announces it', async () => {
    const intro = eventTypeFixture({ title: 'Intro' });
    serve([intro]);
    const { user } = renderRoute(PATH);
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    await user.click(await screen.findByRole('button', { name: 'Copy link to Intro' }));

    expect(writeText).toHaveBeenCalledWith(intro.bookingUrl);
    expect(await screen.findByText('Link copied')).toBeInTheDocument();
  });

  it('falls back to a selectable field when the clipboard is unavailable', async () => {
    const intro = eventTypeFixture({ title: 'Intro' });
    serve([intro]);
    const { user } = renderRoute(PATH);
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));

    await user.click(await screen.findByRole('button', { name: 'Copy link to Intro' }));

    expect(await screen.findByLabelText('Booking link for Intro')).toHaveValue(intro.bookingUrl);
  });
});

describe('menu', () => {
  it('duplicates', async () => {
    const intro = eventTypeFixture({ title: 'Intro' });
    const copy = eventTypeFixture({ title: 'Intro (copy)', active: false });
    let items = [intro];
    server.use(
      http.get(`${API}/event-types`, () => HttpResponse.json(ok(items))),
      http.post(`${API}/event-types/${intro.id}/duplicate`, () => {
        items = [intro, copy];
        return HttpResponse.json(ok({ ...copy, settings: defaultSettings }), { status: 201 });
      }),
    );
    const { user } = renderRoute(PATH);

    await user.click(await screen.findByRole('button', { name: 'More actions for Intro' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));

    expect(await screen.findByRole('heading', { name: 'Intro (copy)' })).toBeInTheDocument();
  });

  it('deletes after confirming; cancel keeps it', async () => {
    const intro = eventTypeFixture({ title: 'Intro' });
    let deleted = 0;
    serve([intro]);
    server.use(
      http.delete(`${API}/event-types/${intro.id}`, () => {
        deleted += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderRoute(PATH);
    const openDelete = async () => {
      await user.click(await screen.findByRole('button', { name: 'More actions for Intro' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
      return screen.findByRole('alertdialog');
    };

    const first = await openDelete();
    expect(
      within(first).getByText('Existing bookings are kept. The link stops working.'),
    ).toBeInTheDocument();
    await user.click(within(first).getByRole('button', { name: 'Cancel' }));
    expect(deleted).toBe(0);
    expect(screen.getByRole('heading', { name: 'Intro' })).toBeInTheDocument();

    const second = await openDelete();
    await user.click(within(second).getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Intro' })).not.toBeInTheDocument();
    });
    expect(deleted).toBe(1);
  });
});

describe('reorder', () => {
  // jsdom has no layout: give each sortable row a distinct box so dnd-kit can move between them.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const row = this.closest<HTMLElement>('[data-sortable-index]');
      const index = Number(row?.dataset.sortableIndex ?? 0);
      const top = index * 100;
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        bottom: top + 80,
        right: 400,
        width: 400,
        height: 80,
        toJSON: () => ({}),
      };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const three = () => [
    eventTypeFixture({ title: 'A', position: 0 }),
    eventTypeFixture({ title: 'B', position: 1 }),
    eventTypeFixture({ title: 'C', position: 2 }),
  ];

  it('moves an item with the keyboard and sends the new order', async () => {
    const items = three();
    serve(items);
    let body: unknown;
    server.use(
      http.put(`${API}/event-types/order`, async ({ request }) => {
        body = await request.json();
        const ids = (body as { ids: string[] }).ids;
        return HttpResponse.json(
          ok(ids.map((id, position) => ({ ...items.find((item) => item.id === id), position }))),
        );
      }),
    );
    const { user } = renderRoute(PATH);
    const handle = await screen.findByRole('button', { name: 'Reorder A' });

    handle.focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowDown}');
    await user.keyboard(' ');

    await waitFor(() => {
      expect(body).toEqual({ ids: [items[1]?.id, items[0]?.id, items[2]?.id] });
    });
    expect(cardTitles()).toEqual(['B', 'A', 'C']);
  });

  it('restores the original order when saving fails', async () => {
    serve(three());
    server.use(
      http.put(`${API}/event-types/order`, () =>
        HttpResponse.json(failure('ORDER_MISMATCH', 'The list changed'), { status: 400 }),
      ),
    );
    const { user } = renderRoute(PATH);
    const handle = await screen.findByRole('button', { name: 'Reorder A' });

    handle.focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowDown}');
    await user.keyboard(' ');

    expect(
      await screen.findByText('Could not save the new order. Please try again.'),
    ).toBeInTheDocument();
    expect(cardTitles()).toEqual(['A', 'B', 'C']);
  });
});

describe('accessibility', () => {
  it('has no axe violations', async () => {
    serve([
      eventTypeFixture({ title: 'Intro' }),
      eventTypeFixture({ title: 'Off one', active: false }),
    ]);
    const { container } = renderRoute(PATH);
    await screen.findByRole('heading', { name: 'Intro' });

    expect((await axe(container)).violations).toEqual([]);
  });
});
