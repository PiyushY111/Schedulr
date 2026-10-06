import type { HolidayCountryOption } from '@scheduler/shared';

/**
 * The dialog's first country: the last import, else the browser's region (`en-IN` → `IN`) when
 * there is holiday data for it, else none (the owner searches).
 */
export function defaultCountry(
  saved: string | null,
  countries: readonly HolidayCountryOption[],
  language: string,
): string {
  if (saved !== null) return saved;
  let region: string | undefined;
  try {
    region = new Intl.Locale(language).maximize().region;
  } catch {
    region = undefined;
  }
  return region !== undefined && countries.some((country) => country.code === region) ? region : '';
}
