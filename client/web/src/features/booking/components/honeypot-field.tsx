import type * as React from 'react';

/**
 * Bot trap (Phase 8 M2): a field people never see. It is moved off-screen (not `display:none`,
 * which many bots skip), out of the tab order, without autofill, and hidden from assistive tech,
 * so only automated fillers type into it. Its name is deliberately ordinary.
 */
export function HoneypotField({ ref }: { ref: React.Ref<HTMLInputElement> }) {
  return (
    <div aria-hidden="true" className="absolute -left-[10000px] top-0 h-px w-px overflow-hidden">
      <label htmlFor="booking-website">Website</label>
      <input
        ref={ref}
        id="booking-website"
        name="website"
        type="text"
        tabIndex={-1}
        autoComplete="off"
        defaultValue=""
      />
    </div>
  );
}
