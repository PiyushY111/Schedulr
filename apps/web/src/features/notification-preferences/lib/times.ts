const QUARTERS = ['00', '15', '30', '45'] as const;

/** Every `HH:mm` a digest can go out at: 00:00 … 23:45 on a 15-minute step. */
export const DIGEST_TIMES: readonly string[] = Array.from({ length: 24 }, (_, hour) =>
  QUARTERS.map((minute) => `${String(hour).padStart(2, '0')}:${minute}`),
).flat();

/** 00:00–03:59: the hours daylight-saving changes skip or repeat in many zones. */
export const isNightTime = (time: string): boolean => Number(time.slice(0, 2)) < 4;

/** ISO weekdays, Monday first. */
export const WEEKDAYS = [
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' },
  { value: 7, label: 'Sunday' },
] as const;
