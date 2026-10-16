/** [30] → "30 min"; [15, 30] → "15 or 30 min"; [15, 30, 60] → "15, 30 or 60 min". */
export function formatDurations(durations: readonly number[]): string {
  const labels = durations.map(String);
  const last = labels.pop();
  return labels.length === 0 ? `${last ?? ''} min` : `${labels.join(', ')} or ${last ?? ''} min`;
}
