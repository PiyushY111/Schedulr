import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import type { HolidayPreviewItem } from '@scheduler/shared';
import { todayIn } from '@scheduler/shared';

import { API, ok, owner } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Next year in the owner's zone: no holiday is in the past. */
const YEAR = Number(todayIn(owner.timeZone).slice(0, 4)) + 1;
const item = (
  date: string,
  slug: string,
  name: string,
  extra: Partial<HolidayPreviewItem> = {},
): HolidayPreviewItem => ({
  key: `${String(YEAR)}-${date}:${slug}`,
  date: `${String(YEAR)}-${date}`,
  name,
  imported: false,
  keptManual: false,
  ...extra,
});

const ITEMS = [
  item('01-26', 'republic-day', 'Republic Day', { imported: true }),
  item('08-15', 'independence-day', 'Independence Day'),
  item('10-02', 'gandhi-jayanti', 'Gandhi Jayanti'),
  item('12-25', 'christmas-day', 'Christmas Day', { keptManual: true }),
];

function serve() {
  const imports: unknown[] = [];
  server.use(
    http.get(`${API}/global-rules`, () => HttpResponse.json(ok([]))),
    http.post(`${API}/global-rules/preview`, () =>
      HttpResponse.json(ok({ eventTypeId: null, removed: 0, days: [] })),
    ),
    http.get(`${API}/holidays/countries`, () =>
      HttpResponse.json(
        ok([
          { code: 'IN', name: 'India' },
          { code: 'US', name: 'United States' },
        ]),
      ),
    ),
    http.get(`${API}/holidays/country`, () => HttpResponse.json(ok({ country: 'IN' }))),
    http.get(`${API}/holidays/preview`, () => HttpResponse.json(ok(ITEMS))),
    http.post(`${API}/holidays/import`, async ({ request }) => {
      imports.push(await request.json());
      return HttpResponse.json(ok({ imported: 2, skipped: 0 }));
    }),
  );
  return imports;
}

async function openDialog() {
  const imports = serve();
  const view = renderRoute('/app/settings/scheduling-rules');
  await view.user.click(await screen.findByRole('button', { name: 'Import public holidays' }));
  const dialog = await screen.findByRole('dialog', { name: 'Import public holidays' });
  await within(dialog).findByText('Republic Day');
  return { ...view, dialog: within(dialog), dialogElement: dialog, imports };
}

describe('holiday import dialog', () => {
  it('defaults to the last imported country and marks imported and kept dates', async () => {
    const { dialog } = await openDialog();

    expect(dialog.getByRole('combobox', { name: 'Country' })).toHaveValue('India');
    expect(dialog.getByText('Imported')).toBeInTheDocument();
    expect(dialog.getByRole('checkbox', { name: /Christmas Day/ })).toBeDisabled();
    expect(dialog.getByText('You set this date yourself')).toBeInTheDocument();
  });

  it('imports only the ticked holidays', async () => {
    const { user, dialog, imports } = await openDialog();
    await user.selectOptions(dialog.getByLabelText('Year'), String(YEAR));

    await user.click(dialog.getByRole('checkbox', { name: /Gandhi Jayanti/ }));
    await user.click(dialog.getByRole('button', { name: 'Import 2 holidays' }));

    await waitFor(() => {
      expect(imports).toEqual([
        {
          country: 'IN',
          year: YEAR,
          keys: [`${String(YEAR)}-01-26:republic-day`, `${String(YEAR)}-08-15:independence-day`],
        },
      ]);
    });
    expect(await screen.findByText('Imported 2 holidays')).toBeInTheDocument();
  });

  it('searches countries by name', async () => {
    const { user, dialog } = await openDialog();
    const country = dialog.getByRole('combobox', { name: 'Country' });

    await user.clear(country);
    await user.type(country, 'unit');
    await user.click(dialog.getByRole('option', { name: /United States/ }));

    expect(country).toHaveValue('United States');
  });

  it('has no axe violations and closes on Escape', async () => {
    const { user, dialogElement } = await openDialog();

    expect((await axe(dialogElement)).violations).toEqual([]);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Import public holidays' })).toHaveFocus();
  });
});
