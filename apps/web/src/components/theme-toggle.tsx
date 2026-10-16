import { Laptop, Moon, Sun } from 'lucide-react';
import * as React from 'react';

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  revealThemeChange,
} from '@scheduler/ui';

import type { Theme } from '../lib/theme-context.ts';
import { useTheme } from '../lib/theme-context.ts';

const resolvesDark = (theme: Theme) =>
  theme === 'dark' ||
  (theme === 'system' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches);

const OPTIONS: { theme: Theme; label: string; Icon: typeof Sun }[] = [
  { theme: 'light', label: 'Light', Icon: Sun },
  { theme: 'dark', label: 'Dark', Icon: Moon },
  { theme: 'system', label: 'System', Icon: Laptop },
];

/** Light, dark or system; the new theme spreads from this button (DevClub UI reveal). */
export function ThemeToggle() {
  const { setTheme } = useTheme();
  const trigger = React.useRef<HTMLButtonElement>(null);

  const choose = (theme: Theme) => {
    revealThemeChange(trigger.current, () => {
      // Paint the new theme inside the transition; the provider then persists it.
      document.documentElement.classList.toggle('dark', resolvesDark(theme));
      setTheme(theme);
    });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size="icon"
          aria-label="Toggle theme"
          className="relative"
        >
          <Sun className="rotate-0 scale-100 transition-transform duration-300 dark:-rotate-90 dark:scale-0" />
          <Moon className="absolute rotate-90 scale-0 transition-transform duration-300 dark:rotate-0 dark:scale-100" />
          <span className="sr-only">Toggle theme</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {OPTIONS.map(({ theme, label, Icon }) => (
          <DropdownMenuItem
            key={theme}
            onClick={() => {
              choose(theme);
            }}
          >
            <Icon className="mr-2 h-4 w-4" />
            <span>{label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
