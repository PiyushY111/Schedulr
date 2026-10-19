import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { EventTypeView } from '@scheduler/shared';

import { API, defaultSettings, eventTypeFixture, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 12 M5: the Share & embed panel, from the event list's row menu and the editor header. */

const intro = eventTypeFixture({ title: 'Intro', slug: 'intro' });

function serve(items: EventTypeView[] = [intro]) {
  server.use(
    http.get(`${API}/event-types`, () => HttpResponse.json(ok(items))),
    http.get(`${API}/event-types/:id`, () =>
      HttpResponse.json(ok({ ...intro, settings: defaultSettings })),
    ),
  );
}

async function openFromList() {
  serve();
  const rendered = renderRoute('/app/event-types');
  await rendered.user.click(await screen.findByRole('button', { name: 'More actions for Intro' }));
  await rendered.user.click(await screen.findByRole('menuitem', { name: 'Share & embed' }));
  return { ...rendered, dialog: await screen.findByRole('dialog', { name: 'Share Intro' }) };
}

describe('Share & embed panel', () => {
  it('opens from the row menu on the Link tab, accessible', async () => {
    const { dialog } = await openFromList();

    expect(within(dialog).getByRole('tab', { name: 'Link', selected: true })).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Booking link')).toHaveValue(intro.bookingUrl);
    expect((await axe(dialog)).violations).toEqual([]);
  });

  it('opens from the editor header', async () => {
    serve();
    const { user } = renderRoute(`/app/event-types/${intro.id}`);

    await user.click(await screen.findByRole('button', { name: 'Share & embed' }));

    expect(await screen.findByRole('dialog', { name: 'Share Intro' })).toBeInTheDocument();
  });

  it('adds UTM fields to the link and copies it, announcing "Copied"', async () => {
    const { user, dialog } = await openFromList();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    await user.type(within(dialog).getByLabelText('Source'), 'newsletter');
    await user.click(within(dialog).getByRole('button', { name: 'Copy link' }));

    const tagged = `${intro.bookingUrl}?utm_source=newsletter`;
    expect(within(dialog).getByLabelText('Booking link')).toHaveValue(tagged);
    expect(writeText).toHaveBeenCalledWith(tagged);
    expect(within(dialog).getByRole('status')).toHaveTextContent('Copied');
  });

  it('says so when the clipboard refuses', async () => {
    const { user, dialog } = await openFromList();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));

    await user.click(within(dialog).getByRole('button', { name: 'Copy link' }));

    expect(within(dialog).getByRole('status')).toHaveTextContent(/could not copy/i);
  });

  it('switches tabs with the arrow keys and shows the QR code with downloads', async () => {
    const { user, dialog } = await openFromList();

    within(dialog).getByRole('tab', { name: 'Link' }).focus();
    await user.keyboard('{ArrowRight}');

    expect(within(dialog).getByRole('tab', { name: 'QR code', selected: true })).toHaveFocus();
    const qr = within(dialog).getByRole('img', { name: 'QR code for Intro' });
    expect(qr).toHaveAttribute('src', `${API}/public/jane/intro/qr.svg`);
    expect(within(dialog).getByRole('link', { name: 'Download SVG' })).toHaveAttribute(
      'href',
      `${API}/public/jane/intro/qr.svg`,
    );
    expect(within(dialog).getByRole('link', { name: 'Download PNG' })).toHaveAttribute(
      'href',
      `${API}/public/jane/intro/qr.png?size=1024`,
    );
  });

  it('builds the embed snippet from the chosen options and copies it', async () => {
    const { user, dialog } = await openFromList();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    await user.click(within(dialog).getByRole('tab', { name: 'Embed' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Floating badge' }));
    await user.clear(within(dialog).getByLabelText('Badge text'));
    await user.type(within(dialog).getByLabelText('Badge text'), 'Talk to us');
    await user.selectOptions(within(dialog).getByLabelText('Theme'), 'dark');

    const snippet = within(dialog).getByLabelText<HTMLTextAreaElement>('Embed code');
    expect(snippet.value).toContain(`Schedulr('badge'`);
    expect(snippet.value).toContain('"text":"Talk to us"');
    expect(snippet.value).toContain('"theme":"dark"');
    expect(within(dialog).queryByLabelText('Button text')).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Copy code' }));
    expect(writeText).toHaveBeenCalledWith(snippet.value);
    expect(within(dialog).getByRole('status')).toHaveTextContent('Copied');
  });

  it('previews the embed page with the chosen options', async () => {
    const { user, dialog } = await openFromList();

    await user.click(within(dialog).getByRole('tab', { name: 'Embed' }));
    await user.click(within(dialog).getByLabelText('Hide event details'));
    await user.click(within(dialog).getByRole('tab', { name: 'Preview' }));

    const frame = within(dialog).getByTitle('Preview of the booking page for Intro');
    const src = new URL(frame.getAttribute('src') ?? '');
    expect(src.pathname).toBe('/embed/jane/intro');
    expect(src.searchParams.get('hide_details')).toBe('1');
  });
});
