# Design tokens

`packages/ui/src/styles/tokens.css` is the implementation, and this document describes it. If the two disagree, the CSS wins: update this file in the same change that edits the tokens.

## Where tokens live

| File                                                   | Role                                                                                                                                                                                 |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/ui/src/styles/tokens.css`                    | Raw CSS custom properties: colors for `:root` (light) and `.dark`, plus `--radius` and its steps                                                                                     |
| `packages/ui/src/styles/globals.css`                   | `@import 'tailwindcss'`, imports `tokens.css`, maps tokens into Tailwind v4 with `@theme inline` (`--color-*`, `--radius-*`), base layer sets border, body background and text color |
| `apps/web/src/index.css`                               | One line: `@import '@scheduler/ui/styles.css'`                                                                                                                                       |
| Tailwind v4 defaults (`tailwindcss@4.3.3` `theme.css`) | Everything not overridden: typography, spacing, shadows, easing, breakpoints                                                                                                         |

Components use the semantic utilities (`bg-background`, `text-muted-foreground`, `ring-ring`, `rounded-lg` …), never raw color values.

## Theming

- Three modes: light, dark, system. `ThemeProvider` (`apps/web/src/lib/theme.tsx`) stores the choice in `localStorage` key `theme` and toggles the `dark` class on `<html>`; system mode follows `prefers-color-scheme` live.
- `apps/web/public/theme-init.js` runs before the app bundle and applies the class early, so there is no light flash on dark-mode loads.
- `globals.css` declares `@custom-variant dark (&:where(.dark, .dark *));`, so Tailwind's `dark:` utilities (theme toggle icon swap, the dashboard's `dark:text-emerald-400`) follow the same `.dark` class as the token colors, not the OS setting.

## Color

"Calm & focused" (UI revamp, 2026-10-16): warm paper, deep ink and one electric-blue accent. Values are transcribed from `tokens.css` (OKLCH); hex is the computed sRGB equivalent, for reference only.

| Token                      | Light                    | Light hex | Dark                     | Dark hex  | Used for                                               |
| -------------------------- | ------------------------ | --------- | ------------------------ | --------- | ------------------------------------------------------ |
| `--background`             | `oklch(0.983 0.004 75)`  | `#fbf9f6` | `oklch(0.18 0.01 265)`   | `#0f1216` | Page background (warm paper)                           |
| `--foreground`             | `oklch(0.205 0.01 265)`  | `#15171c` | `oklch(0.95 0.004 75)`   | `#f0eeeb` | Body text (ink)                                        |
| `--card`                   | `oklch(1 0 0)`           | `#ffffff` | `oklch(0.225 0.012 265)` | `#191c22` | Cards and sheets                                       |
| `--card-foreground`        | `oklch(0.205 0.01 265)`  | `#15171c` | `oklch(0.95 0.004 75)`   | `#f0eeeb` | Text on cards                                          |
| `--popover`                | `oklch(1 0 0)`           | `#ffffff` | `oklch(0.225 0.012 265)` | `#191c22` | Menus, dropdowns, ConfirmMorph prompt                  |
| `--popover-foreground`     | `oklch(0.205 0.01 265)`  | `#15171c` | `oklch(0.95 0.004 75)`   | `#f0eeeb` | Text in menus                                          |
| `--primary`                | `oklch(0.55 0.24 266)`   | `#2f5cfa` | `oklch(0.66 0.19 268)`   | `#6187ff` | Accent: candy buttons, selected day/time, links, rails |
| `--primary-foreground`     | `oklch(0.99 0.003 75)`   | `#fdfbfa` | `oklch(0.16 0.01 265)`   | `#0b0d12` | Text on primary                                        |
| `--secondary`              | `oklch(0.946 0.006 80)`  | `#efede9` | `oklch(0.27 0.012 265)`  | `#24262c` | Side panels, secondary buttons                         |
| `--secondary-foreground`   | `oklch(0.205 0.01 265)`  | `#15171c` | `oklch(0.95 0.004 75)`   | `#f0eeeb` | Text on secondary                                      |
| `--muted`                  | `oklch(0.946 0.006 80)`  | `#efede9` | `oklch(0.27 0.012 265)`  | `#24262c` | Skeletons, subtle panels                               |
| `--muted-foreground`       | `oklch(0.47 0.012 265)`  | `#575b62` | `oklch(0.72 0.01 265)`   | `#a1a5ab` | Secondary text, icons                                  |
| `--accent`                 | `oklch(0.955 0.025 270)` | `#e9f0ff` | `oklch(0.3 0.06 268)`    | `#212c4c` | Blue wash: hover, selected time, attention tiles       |
| `--accent-foreground`      | `oklch(0.32 0.14 266)`   | `#112879` | `oklch(0.95 0.004 75)`   | `#f0eeeb` | Text on accent                                         |
| `--destructive`            | `oklch(0.52 0.2 27)`     | `#c2181d` | `oklch(0.7 0.17 25)`     | `#f66d67` | Destructive actions, errors                            |
| `--destructive-foreground` | `oklch(0.99 0.003 75)`   | `#fdfbfa` | `oklch(0.16 0.01 265)`   | `#0b0d12` | Text on destructive                                    |
| `--success`                | `oklch(0.52 0.13 155)`   | `#007e46` | `oklch(0.72 0.14 155)`   | `#4ebe7d` | Confirmations, success badges                          |
| `--success-foreground`     | `oklch(0.99 0.003 75)`   | `#fdfbfa` | `oklch(0.16 0.01 265)`   | `#0b0d12` | Text on success                                        |
| `--border`                 | `oklch(0.905 0.007 80)`  | `#e2dfdb` | `oklch(0.3 0.012 265)`   | `#2b2e34` | All borders                                            |
| `--input`                  | `oklch(0.65 0.01 265)`   | `#8c8f95` | `oklch(0.52 0.012 265)`  | `#656970` | Field outlines                                         |
| `--ring`                   | `oklch(0.55 0.24 266)`   | `#2f5cfa` | `oklch(0.66 0.19 268)`   | `#6187ff` | Focus ring                                             |

### Contrast (WCAG 2.x)

Computed, not estimated: OKLCH → OKLab → linear sRGB (Ottosson matrices, clamped to gamut) → WCAG relative luminance → `(L1 + 0.05) / (L2 + 0.05)`. Thresholds: 4.5 for normal text, 3.0 for large text and non-text UI (WCAG 1.4.3, 1.4.11).

| Pair (foreground on background)           | Light | Dark  | Requirement | Result |
| ----------------------------------------- | ----- | ----- | ----------- | ------ |
| `foreground` on `background`              | 17.06 | 16.25 | 4.5         | Pass   |
| `primary-foreground` on `primary`         | 5.04  | 5.95  | 4.5         | Pass   |
| `primary` on `background`                 | 4.94  | 5.77  | 4.5         | Pass   |
| `secondary-foreground` on `secondary`     | 15.30 | 13.02 | 4.5         | Pass   |
| `muted-foreground` on `background`        | 6.50  | 7.58  | 4.5         | Pass   |
| `muted-foreground` on `muted`             | 5.83  | 6.07  | 4.5         | Pass   |
| `accent-foreground` on `accent`           | 11.48 | 11.87 | 4.5         | Pass   |
| `destructive-foreground` on `destructive` | 5.94  | 6.74  | 4.5         | Pass   |
| `destructive` on `background`             | 5.82  | 6.53  | 4.5         | Pass   |
| `success-foreground` on `success`         | 5.02  | 8.30  | 4.5         | Pass   |
| `success` on `background`                 | 4.92  | 8.04  | 4.5         | Pass   |
| `input` on `background`                   | 3.08  | 3.41  | 3.0         | Pass   |
| `ring` on `background`                    | 4.94  | 5.77  | 3.0         | Pass   |

## Typography

One family: **Manrope Variable** (`@fontsource-variable/manrope@5.3.0`, OFL), self-hosted because the CSP allows fonts from `'self'` only. `--font-sans` is `'Manrope Variable', ui-sans-serif, system-ui, sans-serif`; browsers fetch only the subsets a page uses (Latin ≈ 25 KB). Times use `tabular-nums` so they line up. `body` is antialiased; `h1`–`h3` get −0.015em tracking and balanced wrapping. `--font-mono` (system monospace) remains for codes and IDs.

| Utility     | Size             | Line height | Used for today                             |
| ----------- | ---------------- | ----------- | ------------------------------------------ |
| `text-xs`   | 0.75rem / 12 px  | 1rem        | Captions, badges, small buttons            |
| `text-sm`   | 0.875rem / 14 px | 1.25rem     | Default UI text, inputs, buttons, nav      |
| `text-base` | 1rem / 16 px     | 1.5rem      | List item titles, large buttons            |
| `text-lg`   | 1.125rem / 18 px | 1.75rem     | Logo wordmark                              |
| `text-xl`   | 1.25rem / 20 px  | 1.75rem     | Error card title                           |
| `text-2xl`  | 1.5rem / 24 px   | 2rem        | Auth and profile card titles, stat numbers |
| `text-3xl`  | 1.875rem / 30 px | 2.25rem     | Page `h1`                                  |

- Weights: `font-medium` 500 (buttons, labels), `font-semibold` 600 (logo, active nav), `font-bold` 700 (headings, stats).
- Headings use `tracking-tight` (−0.025em).
- Hindi for public pages is on the [roadmap](../roadmap.md); the system stack's `Noto Sans` covers Devanagari on most platforms, but verify rendering before relying on it.

## Spacing and sizing

Tailwind v4 base unit `--spacing: 0.25rem` (4 px); every `p-*`, `gap-*`, `h-*` step is a multiple.

| Pattern                             | Value                                         |
| ----------------------------------- | --------------------------------------------- |
| Page padding (owner, public)        | `p-4` 16 px → `sm:p-6` 24 px → `lg:p-8` 32 px |
| Header height                       | `h-16` 64 px                                  |
| Owner sidebar / mobile drawer width | `w-64` 256 px                                 |
| Owner content max width             | `max-w-7xl` 80rem                             |
| Public content max width            | `max-w-4xl` 56rem                             |
| Auth card max width                 | `max-w-md` 28rem                              |
| Control height: default / sm / lg   | `h-9` 36 px / `h-8` 32 px / `h-10` 40 px      |
| Icon button                         | `h-9 w-9` 36 px                               |
| Stacks and grids                    | `space-y-1…6`, `gap-2…6`                      |

All interactive targets today are at least 32 px, above the WCAG 2.2 target-size minimum of 24 px (2.5.8).

## Radius

| Token          | Definition                  | Value  | Used for                          |
| -------------- | --------------------------- | ------ | --------------------------------- |
| `--radius`     | base                        | 0.5rem |                                   |
| `--radius-sm`  | `calc(var(--radius) - 4px)` | 4 px   | Menu items, sheet close button    |
| `--radius-md`  | `calc(var(--radius) - 2px)` | 6 px   | Buttons, inputs, menus, skeletons |
| `--radius-lg`  | `var(--radius)`             | 8 px   | Logo tile, nav items, list rows   |
| `--radius-xl`  | `calc(var(--radius) + 4px)` | 12 px  | Cards                             |
| `rounded-full` | Tailwind                    | —      | Avatars, status pills             |

Changing `--radius` rescales every step. Steps above `xl` (`2xl`, `3xl`) are Tailwind defaults and unused.

## Shadows

Soft "sheets of paper" depth, defined in `globals.css` with a themed `--shadow-color` (dark mode uses a near-black so shadows stay visible against the dark background).

| Utility     | Value                                            | Used for                                   |
| ----------- | ------------------------------------------------ | ------------------------------------------ |
| `shadow-xs` | `0 1px 2px hsl(var(--shadow-color) / 0.06)`      | Inputs, outline buttons, time slots, tiles |
| `shadow-sm` | two layers, 2 px / 6 px at 5 %                   | Cards                                      |
| `shadow-md` | `0 2px 4px … / 0.05, 0 8px 24px -6px … / 0.12`   | Booking and confirmation cards             |
| `shadow-lg` | `0 4px 8px … / 0.06, 0 24px 48px -12px … / 0.18` | Dialogs, menus                             |

Candy buttons (the DevClub UI finish in `button.tsx`) carry their own coloured glow and inner highlights instead.

## Motion

| Token / utility                              | Value                                                                | Used for                                                          |
| -------------------------------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `--default-transition-duration`              | 150 ms                                                               | `transition-colors`, `transition-all` (buttons, nav, theme icons) |
| `--default-transition-timing-function`       | `cubic-bezier(0.4, 0, 0.2, 1)`                                       | Same                                                              |
| `--ease-in` / `--ease-out` / `--ease-in-out` | `cubic-bezier(0.4, 0, 1, 1)` / `(0, 0, 0.2, 1)` / `(0.4, 0, 0.2, 1)` | Sheet uses `ease-in-out`                                          |
| Sheet open / close                           | `duration-500` / `duration-300`                                      | Mobile nav drawer                                                 |
| `animate-pulse`                              | `pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite`                     | `Skeleton`                                                        |

- `DropdownMenu` and `Sheet` enter/exit animations (`animate-in`, `fade-in-0`, `zoom-in-95`, `slide-in-from-*`) come from `tw-animate-css`, imported in `globals.css`.
- `globals.css` has a `prefers-reduced-motion: reduce` rule that cuts every animation and transition to near zero, so overlays, the theme icon swap and the skeleton pulse appear instantly for users who ask for less motion.
- `globals.css` also declares `@source '../components'`: apps load `@scheduler/ui` through `node_modules`, which Tailwind's automatic detection skips, so without it component-only classes would not be generated.

## Breakpoints

Tailwind v4 defaults, verified in `tailwindcss@4.3.3` `theme.css`; not overridden.

| Name  | Min width       | Layout effect today                                                                        |
| ----- | --------------- | ------------------------------------------------------------------------------------------ |
| `sm`  | 40rem / 640 px  | Larger page padding; dashboard stat grid goes to 2 columns; profile header goes horizontal |
| `md`  | 48rem / 768 px  | Dashboard header row goes horizontal                                                       |
| `lg`  | 64rem / 1024 px | Owner sidebar replaces the drawer; stat grid 3 columns; `lg:p-8`                           |
| `xl`  | 80rem / 1280 px | Unused so far                                                                              |
| `2xl` | 96rem / 1536 px | Unused                                                                                     |

The minimum supported mobile width is 360 px.

## Focus ring

| Element                    | Classes                                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `Button`                   | `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background` |
| Inputs (placeholder pages) | `focus-visible:ring-1 focus-visible:ring-ring`                                                                                             |
| Nav links, logo link       | `focus-visible:ring-2 focus-visible:ring-ring` (no offset)                                                                                 |
| Sheet close button         | `focus:ring-2 focus:ring-ring focus:ring-offset-2 ring-offset-background`                                                                  |
| Menu items                 | `focus:bg-accent focus:text-accent-foreground` plus `focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`                |
| Skip link                  | Visible on focus, `bg-primary` with `ring-2 ring-ring`                                                                                     |

- `Button` pairs `ring-offset-2` with `ring-offset-background`, so the offset gap matches the page in both themes.
- `--ring` meets 3:1 against the background in both themes (4.73 light, 4.18 dark).
- The `accent` background alone is a weak focus cue (`accent` vs `popover` is 1.09 light / 1.31 dark), so keyboard focus on menu items also draws an inset ring (ring on accent: 4.34 light / 3.19 dark).
