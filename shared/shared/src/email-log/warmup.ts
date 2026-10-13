import { z } from 'zod';

/**
 * Phase 10 M10: daily send caps per provider group while a domain builds reputation. Day 1 is the
 * UTC day warm-up started; a step applies from its day until the next step; no cap from
 * `unlimitedFromDay` on. Stored in `EmailDomain.warmupSchedule` (null = this default).
 */
const MAX_STEPS = 60;
const MAX_DAY = 365;
const MAX_CAP = 1_000_000;

const stepSchema = z.strictObject({
  day: z.int().min(1).max(MAX_DAY),
  cap: z.int().min(1).max(MAX_CAP),
});

export const warmupScheduleSchema = z
  .strictObject({
    steps: z.array(stepSchema).min(1).max(MAX_STEPS),
    unlimitedFromDay: z.int().min(2).max(MAX_DAY),
  })
  .superRefine(({ steps, unlimitedFromDay }, ctx) => {
    if (steps[0]?.day !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['steps', 0, 'day'],
        message: 'The first step is day 1',
      });
    }
    steps.forEach((step, i) => {
      const previous = steps[i - 1];
      if (previous === undefined) return;
      if (step.day <= previous.day) {
        ctx.addIssue({ code: 'custom', path: ['steps', i, 'day'], message: 'Days must increase' });
      }
      if (step.cap < previous.cap) {
        ctx.addIssue({
          code: 'custom',
          path: ['steps', i, 'cap'],
          message: 'Caps must not go down',
        });
      }
    });
    const last = steps.at(-1);
    if (last !== undefined && unlimitedFromDay <= last.day) {
      ctx.addIssue({
        code: 'custom',
        path: ['unlimitedFromDay'],
        message: 'Must come after the last step',
      });
    }
  });
export type WarmupSchedule = z.infer<typeof warmupScheduleSchema>;

export const DEFAULT_WARMUP_SCHEDULE: WarmupSchedule = {
  steps: [
    { day: 1, cap: 50 },
    { day: 2, cap: 100 },
    { day: 3, cap: 200 },
    { day: 5, cap: 400 },
    { day: 7, cap: 800 },
    { day: 10, cap: 1500 },
    { day: 14, cap: 3000 },
    { day: 21, cap: 6000 },
  ],
  unlimitedFromDay: 28,
};

/** The stored column → a schedule; null or anything invalid reads as the default. */
export function parseStoredWarmupSchedule(json: unknown): WarmupSchedule {
  const parsed = warmupScheduleSchema.safeParse(json);
  return parsed.success ? parsed.data : DEFAULT_WARMUP_SCHEDULE;
}

/** `PUT /email/domains/:id/warmup`. */
export const warmupUpdateSchema = z.strictObject({ schedule: warmupScheduleSchema });
export type WarmupUpdate = z.infer<typeof warmupUpdateSchema>;
