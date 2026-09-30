import { localDateOf } from '../time';
import type { IanaZone } from '../time';

import type { Slot, SlotDay } from './types';

/** Groups sorted slots by their start's date in the **invitee's** zone, for the API response. */
export function groupByLocalDate(slots: readonly Slot[], inviteeZone: IanaZone): SlotDay[] {
  const days: SlotDay[] = [];
  for (const slot of slots) {
    const date = localDateOf(slot.start, inviteeZone);
    const last = days.at(-1);
    if (last?.date === date) last.slots.push(slot);
    else days.push({ date, slots: [slot] });
  }
  return days;
}
