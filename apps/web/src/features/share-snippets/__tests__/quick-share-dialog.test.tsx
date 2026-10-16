import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { CreatedSnippet } from '@scheduler/shared';

import { API, eventTypeFixture, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 14, 6) }));

/** Phase 11 M6: "Share times by email" from the dashboard's today widget (owner in Asia/Kolkata). */

const EVENT_ID = '00000000-0000-4000-8000-00000000abcd';
const STARTS = ['2026-10-15T04:30:00Z', '2026-10-15T05:30:00Z', '2026-10-15T08:30:00Z'];

const created: CreatedSnippet = {
  snippetId: 'snippet-1',
  links: STARTS.map((startUtc, index) => ({
    index,
    url: `https://cal.test/q/token-${String(index)}`,
    startUtc,
    endUtc: startUtc.replace(':30:', ':59:'),
  })),
  html: '<table><tr><td><a href="https://cal.test/q/token-0">Thu 15 Oct · 10:00–10:30 IST</a></td></tr></table>',
  text: '• Thu 15 Oct, 10:00–10:30 IST — https://cal.test/q/token-0',
};

function serve(respond: () => Response = () => HttpResponse.json(ok(created), { status: 201 })) {
  const bodies: unknown[] = [];
  server.use(
    http.get(`${API}/event-types`, () =>
      HttpResponse.json(ok([eventTypeFixture({ id: EVENT_ID, title: 'Intro call' })])),
    ),
    http.get(`${API}/share-snippets/slots`, ({ request }) => {
      const url = new URL(request.url);
      const days =
        url.searchParams.get('from') === '2026-10-14'
          ? [
              {
                date: '2026-10-15',
                slots: STARTS.map((start) => ({ start, end: start })),
              },
            ]
          : [];
      return HttpResponse.json(ok({ timeZone: url.searchParams.get('tz'), duration: 30, days }));
    }),
    http.post(`${API}/share-snippets`, async ({ request }) => {
      bodies.push(await request.json());
      return respond();
    }),
  );
  return bodies;
}

class FakeClipboardItem {
  constructor(readonly items: Record<string, Blob>) {}
}

afterEach(() => {
  vi.unstubAllGlobals();
});

async function openDialog() {
  const view = renderRoute('/app');
  await view.user.click(await screen.findByRole('button', { name: 'Share times' }));
  const dialog = await screen.findByRole('dialog', { name: 'Share times by email' });
  return { ...view, dialog };
}

async function pickAll(user: Awaited<ReturnType<typeof openDialog>>['user'], dialog: HTMLElement) {
  for (const time of ['10:00', '11:00', '14:00'])
    await user.click(
      await within(dialog).findByRole('button', { name: new RegExp(`Offer .*${time}`) }),
    );
}

describe('quick-share dialog (Phase 11 M6)', () => {
  it('sends 3 free times, the hold choice and the zone, then previews the email', async () => {
    const bodies = serve();
    const { user, dialog } = await openDialog();

    await pickAll(user, dialog);
    await user.click(within(dialog).getByRole('switch', { name: 'Hold these times for 24 h' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      expect(bodies).toHaveLength(1);
    });
    expect(bodies[0]).toEqual({
      eventTypeId: EVENT_ID,
      slots: STARTS.map((startUtc) => ({ startUtc, durationMin: 30 })),
      timeZone: 'Asia/Kolkata',
      hold: true,
    });
    const preview = await screen.findByTitle('Email preview');
    expect(preview).toHaveAttribute('sandbox', '');
    expect(preview).toHaveAttribute('srcdoc', created.html);
  });

  it('copies HTML and plain text together with ClipboardItem', async () => {
    serve();
    const { user, dialog } = await openDialog();
    const write = vi.spyOn(navigator.clipboard, 'write').mockResolvedValue();
    vi.stubGlobal('ClipboardItem', FakeClipboardItem);
    await pickAll(user, dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    await user.click(await screen.findByRole('button', { name: 'Copy' }));

    await waitFor(() => {
      expect(write).toHaveBeenCalledTimes(1);
    });
    const [item] = write.mock.calls[0]?.[0] as unknown as FakeClipboardItem[];
    expect(Object.keys(item?.items ?? {})).toEqual(['text/html', 'text/plain']);
    expect(await screen.findByText('Copied. Paste it into your email.')).toBeInTheDocument();
  });

  it('falls back to plain text where ClipboardItem is missing, and copies text on its own', async () => {
    serve();
    const { user, dialog } = await openDialog();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    vi.stubGlobal('ClipboardItem', undefined);
    await pickAll(user, dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    await user.click(await screen.findByRole('button', { name: 'Copy' }));
    await user.click(screen.getByRole('button', { name: 'Copy plain text' }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(2);
    });
    expect(writeText).toHaveBeenCalledWith(created.text);
  });

  it('asks for at least 3 times before sending anything', async () => {
    const bodies = serve();
    const { user, dialog } = await openDialog();

    await user.click(await within(dialog).findByRole('button', { name: /Offer .*10:00/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    expect(await within(dialog).findByText('Pick at least 3 times.')).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });

  it('marks the times the API says are no longer free', async () => {
    serve(() =>
      HttpResponse.json(
        failure('SLOT_UNAVAILABLE', 'Some of these times are not free', {
          unavailable: [{ startUtc: STARTS[1], reason: 'taken' }],
        }),
        { status: 409 },
      ),
    );
    const { user, dialog } = await openDialog();
    await pickAll(user, dialog);

    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    expect(
      await within(dialog).findByText(/not free any more \(marked in red\)/),
    ).toBeInTheDocument();
    const selected = within(dialog).getByRole('list', { name: 'Selected times' });
    expect(within(selected).getAllByText('(not free any more)', { exact: false })).toHaveLength(1);
  });

  it('has no accessibility violations', async () => {
    serve();
    const { dialog } = await openDialog();
    await within(dialog).findByRole('button', { name: /Offer .*10:00/ });

    expect((await axe(dialog)).violations).toEqual([]);
  });
});
