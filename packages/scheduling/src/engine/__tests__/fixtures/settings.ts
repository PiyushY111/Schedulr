import type { EngineSettings, WeeklyRule } from '../../types';

export const settings = (overrides: Partial<EngineSettings> = {}): EngineSettings => ({
  durationMin: 30,
  slotStepMin: 30,
  bufferBeforeMin: 0,
  bufferAfterMin: 0,
  minNoticeMin: 0,
  window: { type: 'indefinite' },
  dailyLimit: null,
  weeklyLimit: null,
  weekStart: 1,
  ...overrides,
});

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7] as const;

export const everyDay = (startMinute: number, endMinute: number): WeeklyRule[] =>
  EVERY_DAY.map((weekday) => ({ weekday, startMinute, endMinute }));

export const weekdays = (startMinute: number, endMinute: number): WeeklyRule[] =>
  EVERY_DAY.slice(0, 5).map((weekday) => ({ weekday, startMinute, endMinute }));
