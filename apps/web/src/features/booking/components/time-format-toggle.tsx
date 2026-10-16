import { cn } from '@scheduler/ui';

import type { TimeFormat } from '../hooks/use-time-format.ts';

interface TimeFormatToggleProps {
  value: TimeFormat;
  onChange: (format: TimeFormat) => void;
}

const OPTIONS: { value: TimeFormat; label: string }[] = [
  { value: '12', label: '12h' },
  { value: '24', label: '24h' },
];

export function TimeFormatToggle({ value, onChange }: TimeFormatToggleProps) {
  return (
    <div role="group" aria-label="Time format" className="inline-flex rounded-md border p-0.5">
      {OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          className={cn(
            'rounded px-2.5 py-1 text-xs font-medium',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            value === option.value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
          )}
          onClick={() => {
            onChange(option.value);
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
