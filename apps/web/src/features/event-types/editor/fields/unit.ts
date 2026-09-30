export const UNITS = { minutes: 1, hours: 60, days: 1440 } as const;
export type Unit = keyof typeof UNITS;

const LARGEST_FIRST: Unit[] = ['days', 'hours', 'minutes'];

/** The largest unit that shows `minutes` exactly: 120 → 2 hours, 90 → 90 minutes. */
export function toUnit(minutes: number): { amount: number; unit: Unit } {
  const unit =
    LARGEST_FIRST.find((candidate) => minutes !== 0 && minutes % UNITS[candidate] === 0) ??
    'minutes';
  return { amount: minutes / UNITS[unit], unit };
}

const SHORT: Record<Unit, [string, string]> = {
  minutes: ['min', 'min'],
  hours: ['h', 'h'],
  days: ['day', 'days'],
};

export function formatUnit(minutes: number): string {
  const { amount, unit } = toUnit(minutes);
  const [one, many] = SHORT[unit];
  return `${String(amount)} ${Math.abs(amount) === 1 ? one : many}`;
}
