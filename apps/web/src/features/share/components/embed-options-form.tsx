import { Input, Label } from '@scheduler/ui';

import type { BadgePosition, EmbedMode, EmbedOptions, EmbedTheme } from '../lib/snippet-builder.ts';

const MODES: { value: EmbedMode; label: string; hint: string }[] = [
  { value: 'inline', label: 'Inline', hint: 'The booking page inside your page.' },
  { value: 'popup', label: 'Popup', hint: 'A button that opens it over your page.' },
  { value: 'badge', label: 'Floating badge', hint: 'A corner button on every page.' },
];

const THEMES: { value: EmbedTheme; label: string }[] = [
  { value: 'auto', label: 'Match the visitor' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

const selectClass =
  'native-select flex h-10 w-full rounded-lg border border-input bg-card pl-3 pr-10 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

interface EmbedOptionsFormProps {
  value: EmbedOptions;
  onChange: (next: EmbedOptions) => void;
}

/** The Embed tab's choices; every change produces a new options object. */
export function EmbedOptionsForm({ value, onChange }: EmbedOptionsFormProps) {
  const set = (patch: Partial<EmbedOptions>) => {
    onChange({ ...value, ...patch });
  };
  return (
    <div className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">How it shows</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {MODES.map((mode) => (
            <label
              key={mode.value}
              className="flex cursor-pointer gap-2 rounded-lg border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
            >
              <input
                type="radio"
                name="embed-mode"
                className="mt-0.5"
                aria-labelledby={`embed-mode-${mode.value}`}
                aria-describedby={`embed-mode-${mode.value}-hint`}
                checked={value.mode === mode.value}
                onChange={() => {
                  set({ mode: mode.value });
                }}
              />
              <span>
                <span id={`embed-mode-${mode.value}`} className="block font-medium">
                  {mode.label}
                </span>
                <span
                  id={`embed-mode-${mode.value}-hint`}
                  className="block text-xs text-muted-foreground"
                >
                  {mode.hint}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="embed-theme">Theme</Label>
          <select
            id="embed-theme"
            className={selectClass}
            value={value.theme}
            onChange={(event) => {
              set({ theme: event.target.value as EmbedTheme });
            }}
          >
            {THEMES.map((theme) => (
              <option key={theme.value} value={theme.value}>
                {theme.label}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input
            type="checkbox"
            checked={value.hideDetails}
            onChange={(event) => {
              set({ hideDetails: event.target.checked });
            }}
          />
          Hide event details
        </label>
      </div>
      {value.mode === 'popup' && (
        <div className="space-y-1.5">
          <Label htmlFor="embed-button-text">Button text</Label>
          <Input
            id="embed-button-text"
            maxLength={60}
            value={value.buttonText}
            onChange={(event) => {
              set({ buttonText: event.target.value });
            }}
          />
        </div>
      )}
      {value.mode === 'badge' && <BadgeFields value={value} set={set} />}
    </div>
  );
}

function BadgeFields({
  value,
  set,
}: {
  value: EmbedOptions;
  set: (patch: Partial<EmbedOptions>) => void;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <div className="space-y-1.5">
        <Label htmlFor="embed-badge-text">Badge text</Label>
        <Input
          id="embed-badge-text"
          maxLength={60}
          value={value.badgeText}
          onChange={(event) => {
            set({ badgeText: event.target.value });
          }}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="embed-badge-colour">Badge colour</Label>
        <input
          id="embed-badge-colour"
          type="color"
          className="h-10 w-full cursor-pointer rounded-lg border border-input bg-card p-1"
          value={value.badgeColor}
          onChange={(event) => {
            set({ badgeColor: event.target.value });
          }}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="embed-badge-position">Position</Label>
        <select
          id="embed-badge-position"
          className={selectClass}
          value={value.badgePosition}
          onChange={(event) => {
            set({ badgePosition: event.target.value as BadgePosition });
          }}
        >
          <option value="bottom-right">Bottom right</option>
          <option value="bottom-left">Bottom left</option>
        </select>
      </div>
    </div>
  );
}
