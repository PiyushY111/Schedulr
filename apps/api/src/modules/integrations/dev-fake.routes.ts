import { Router } from 'express';
import { z } from 'zod';

import { FAKE_PRIMARY_CALENDAR } from '@scheduler/integrations';
import type { FakeCalendarProvider } from '@scheduler/integrations';
import { fromIsoUtc } from '@scheduler/scheduling';
import { apiSuccess } from '@scheduler/shared';

import { defined } from '../../lib/defined';
import { validate } from '../../middleware/validate';

const instant = z.string().transform((value, ctx) => {
  try {
    return fromIsoUtc(value);
  } catch {
    ctx.addIssue({ code: 'custom', message: 'Use an RFC 3339 instant' });
    return z.NEVER;
  }
});

const seedSchema = z.strictObject({
  calendarId: z.string().default(FAKE_PRIMARY_CALENDAR.externalId),
  events: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(200),
        start: instant,
        end: instant,
        transparency: z.enum(['opaque', 'transparent']).optional(),
        summary: z.string().max(200).optional(),
      }),
    )
    .max(500),
});

const inspectSchema = z.object({
  calendarId: z.string().default(FAKE_PRIMARY_CALENDAR.externalId),
});

/**
 * Dev/E2E only (`CALENDAR_PROVIDER=fake`, never production): seed busy events into the fake
 * Google and read back what the writer put there. Mounted behind the owner guard.
 */
export function devFakeCalendarRoutes(fake: FakeCalendarProvider): Router {
  const router = Router();
  router.post('/events', validate({ body: seedSchema }), async (req, res) => {
    const { calendarId, events } = req.valid.body as z.infer<typeof seedSchema>;
    await fake.seedEvents(
      calendarId,
      events.map((event) => defined(event)) as Parameters<FakeCalendarProvider['seedEvents']>[1],
    );
    res.status(201).json(apiSuccess({ seeded: events.length }));
  });
  router.get('/events', validate({ query: inspectSchema }), async (req, res) => {
    const { calendarId } = req.valid.query as z.infer<typeof inspectSchema>;
    res.json(apiSuccess(await fake.inspect(calendarId)));
  });
  router.post('/reset', async (_req, res) => {
    await fake.reset();
    res.status(204).end();
  });
  return router;
}
