export const MINUTES_PER_DAY = 1440;

export interface MinuteRange {
  startMinute: number;
  endMinute: number;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** 540 → "09:00" (H24) / "9:00 AM" (H12). 1440 is end of day: "24:00" / "12:00 AM". */
export function formatMinute(minute: number, format: 'H12' | 'H24'): string {
  const hours = Math.floor(minute / 60);
  const minutes = minute % 60;
  if (format === 'H24') return `${pad(hours)}:${pad(minutes)}`;
  const period = hours % 24 < 12 ? 'AM' : 'PM';
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${String(hour12)}:${pad(minutes)} ${period}`;
}

const TIME_24 = /^(\d{1,2}):(\d{2})$/;
const TIME_12 = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/;

/** "9:00 AM", "9am", "17:30", "24:00" → minutes since midnight; anything else → null. */
export function parseTime(text: string): number | null {
  const value = text.trim().toLowerCase();
  const h24 = TIME_24.exec(value);
  if (h24) {
    const hours = Number(h24[1]);
    const minutes = Number(h24[2]);
    if (minutes > 59 || hours > 24 || (hours === 24 && minutes > 0)) return null;
    return hours * 60 + minutes;
  }
  const h12 = TIME_12.exec(value);
  if (h12) {
    const hours = Number(h12[1]);
    const minutes = Number(h12[2] ?? '0');
    if (hours < 1 || hours > 12 || minutes > 59) return null;
    return ((hours % 12) + (h12[3] === 'pm' ? 12 : 0)) * 60 + minutes;
  }
  return null;
}

/** Sorted by start, with touching or overlapping ranges merged. Returns new objects. */
export function normaliseRanges(ranges: readonly MinuteRange[]): MinuteRange[] {
  const sorted = [...ranges].sort((a, b) => a.startMinute - b.startMinute);
  return sorted.reduce<MinuteRange[]>((merged, range) => {
    const last = merged.at(-1);
    if (last !== undefined && range.startMinute <= last.endMinute) {
      return [
        ...merged.slice(0, -1),
        { ...last, endMinute: Math.max(last.endMinute, range.endMinute) },
      ];
    }
    return [...merged, { startMinute: range.startMinute, endMinute: range.endMinute }];
  }, []);
}
