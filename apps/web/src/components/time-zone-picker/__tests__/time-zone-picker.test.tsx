import { render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import { TimeZonePicker } from '../time-zone-picker';
import { usePreferredZone } from '../use-preferred-zone';

// Offsets are computed "now": pin it to a date when New York is on EDT (−04:00).
vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 5, 12) }));
function Picker({ onChange = vi.fn() }: { onChange?: (zone: string) => void }) {
  const [value, setValue] = React.useState('America/New_York');
  return (
    <TimeZonePicker
      id="zone"
      label="Time zone"
      value={value}
      onChange={(zone) => {
        setValue(zone);
        onChange(zone);
      }}
    />
  );
}

const input = () => screen.getByRole('combobox', { name: 'Time zone' });
const optionNames = () => screen.getAllByRole('option').map((o) => o.textContent);

describe('TimeZonePicker', () => {
  it('shows the zone with its current offset', () => {
    render(<Picker />);

    expect(input()).toHaveValue('America/New_York (GMT-04:00)');
    expect(input()).toHaveAttribute('aria-expanded', 'false');
  });

  it.each([
    ['kolkata', 'Asia / Kolkata'],
    ['+05:30', 'Asia / Kolkata'],
    ['india', 'Asia / Kolkata'],
    ['new york', 'America / New York'],
  ])('finds %s', async (query, expected) => {
    const user = userEvent.setup();
    render(<Picker />);

    await user.clear(input());
    await user.type(input(), query);

    expect(input()).toHaveAttribute('aria-expanded', 'true');
    expect(optionNames().some((name) => name.startsWith(expected))).toBe(true);
  });

  it('picks with the arrow keys and Enter, returning the canonical name', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Picker onChange={onChange} />);

    await user.clear(input());
    await user.type(input(), 'berlin');
    await user.keyboard('{ArrowDown}');
    expect(input()).toHaveAttribute('aria-activedescendant');
    await user.keyboard('{Enter}');

    expect(onChange).toHaveBeenCalledWith('Europe/Berlin');
    expect(input()).toHaveAttribute('aria-expanded', 'false');
    expect(input()).toHaveValue('Europe/Berlin (GMT+02:00)');
  });

  it('closes on Escape without changing the zone', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Picker onChange={onChange} />);

    await user.clear(input());
    await user.type(input(), 'tokyo');
    await user.keyboard('{Escape}');

    expect(input()).toHaveAttribute('aria-expanded', 'false');
    expect(input()).toHaveValue('America/New_York (GMT-04:00)');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('says when nothing matches', async () => {
    const user = userEvent.setup();
    render(<Picker />);

    await user.clear(input());
    await user.type(input(), 'atlantis');

    expect(screen.getByText('No matching time zone')).toBeInTheDocument();
  });

  it('has no axe violations while open', async () => {
    const user = userEvent.setup();
    const { container } = render(<Picker />);

    await user.clear(input());
    await user.type(input(), 'london');

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('usePreferredZone', () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('starts from the saved zone and saves changes', () => {
    window.localStorage.setItem('tz', 'Asia/Tokyo');
    const { result, rerender } = renderHook(() => usePreferredZone());

    expect(result.current[0]).toBe('Asia/Tokyo');
    React.act(() => {
      result.current[1]('Europe/Paris');
    });
    rerender();

    expect(result.current[0]).toBe('Europe/Paris');
    expect(window.localStorage.getItem('tz')).toBe('Europe/Paris');
  });

  it('ignores a saved value that is not a zone and falls back to UTC when detection fails', () => {
    window.localStorage.setItem('tz', 'Mars/Base');
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      timeZone: undefined,
    } as unknown as Intl.ResolvedDateTimeFormatOptions);

    const { result } = renderHook(() => usePreferredZone());

    expect(result.current[0]).toBe('UTC');
  });

  it('still works when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { result } = renderHook(() => usePreferredZone());

    React.act(() => {
      result.current[1]('Europe/Paris');
    });

    expect(result.current[0]).toBe('Europe/Paris');
  });
});
