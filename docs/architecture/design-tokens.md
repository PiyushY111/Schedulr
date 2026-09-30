# Design tokens

`client/ui/src/styles/tokens.css` is the implementation, and this document describes it. If the two disagree, the CSS wins: update this file in the same change that edits the tokens.

## Where tokens live

| File                                                   | Role                                                                                                                                                                                 |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `client/ui/src/styles/tokens.css`                      | Raw CSS custom properties: colors for `:root` (light) and `.dark`, plus `--radius` and its steps                                                                                     |
| `client/ui/src/styles/globals.css`                     | `@import 'tailwindcss'`, imports `tokens.css`, maps tokens into Tailwind v4 with `@theme inline` (`--color-*`, `--radius-*`), base layer sets border, body background and text color |
| `client/web/src/index.css`                             | One line: `@import '@scheduler/ui/styles.css'`                                                                                                                                       |
| Tailwind v4 defaults (`tailwindcss@4.3.3` `theme.css`) | Everything not overridden: typography, spacing, shadows, easing, breakpoints                                                                                                         |

Components use the semantic utilities (`bg-background`, `text-muted-foreground`, `ring-ring`, `rounded-lg` …), never raw color values.

## Theming

- Three modes: light, dark, system. `ThemeProvider` (`client/web/src/lib/theme.tsx`) stores the choice in `localStorage` key `theme` and toggles the `dark` class on `<html>`; system mode follows `prefers-color-scheme` live.
- `client/web/public/theme-init.js` runs before the app bundle and applies the class early, so there is no light flash on dark-mode loads.
- `globals.css` declares `@custom-variant dark (&:where(.dark, .dark *));`, so Tailwind's `dark:` utilities (theme toggle icon swap, the dashboard's `dark:text-emerald-400`) follow the same `.dark` class as the token colors, not the OS setting.

## Color

Values are transcribed from `tokens.css` (OKLCH). Hex is the computed sRGB equivalent, for reference only. All colors except `destructive` are neutral (chroma 0).

| Token                      | Light                       | Light hex | Dark                        | Dark hex  | Used for                                   |
| -------------------------- | --------------------------- | --------- | --------------------------- | --------- | ------------------------------------------ |
| `--background`             | `oklch(1 0 0)`              | `#ffffff` | `oklch(0.145 0 0)`          | `#0a0a0a` | Page background                            |
| `--foreground`             | `oklch(0.145 0 0)`          | `#0a0a0a` | `oklch(0.985 0 0)`          | `#fafafa` | Body text                                  |
| `--card`                   | `oklch(1 0 0)`              | `#ffffff` | `oklch(0.145 0 0)`          | `#0a0a0a` | Card surface                               |
| `--card-foreground`        | `oklch(0.145 0 0)`          | `#0a0a0a` | `oklch(0.985 0 0)`          | `#fafafa` | Text on cards                              |
| `--popover`                | `oklch(1 0 0)`              | `#ffffff` | `oklch(0.145 0 0)`          | `#0a0a0a` | Menus, dropdowns                           |
| `--popover-foreground`     | `oklch(0.145 0 0)`          | `#0a0a0a` | `oklch(0.985 0 0)`          | `#fafafa` | Text in menus                              |
| `--primary`                | `oklch(0.205 0 0)`          | `#171717` | `oklch(0.985 0 0)`          | `#fafafa` | Primary buttons, logo tile, links          |
| `--primary-foreground`     | `oklch(0.985 0 0)`          | `#fafafa` | `oklch(0.205 0 0)`          | `#171717` | Text on primary                            |
| `--secondary`              | `oklch(0.97 0 0)`           | `#f5f5f5` | `oklch(0.269 0 0)`          | `#262626` | Secondary buttons, active nav item, badges |
| `--secondary-foreground`   | `oklch(0.205 0 0)`          | `#171717` | `oklch(0.985 0 0)`          | `#fafafa` | Text on secondary                          |
| `--muted`                  | `oklch(0.97 0 0)`           | `#f5f5f5` | `oklch(0.269 0 0)`          | `#262626` | Skeletons, subtle panels, layout tints     |
| `--muted-foreground`       | `oklch(0.439 0 0)`          | `#525252` | `oklch(0.708 0 0)`          | `#a1a1a1` | Secondary text, placeholders, icons        |
| `--accent`                 | `oklch(0.97 0 0)`           | `#f5f5f5` | `oklch(0.269 0 0)`          | `#262626` | Hover and focus background in menus        |
| `--accent-foreground`      | `oklch(0.205 0 0)`          | `#171717` | `oklch(0.985 0 0)`          | `#fafafa` | Text on accent                             |
| `--destructive`            | `oklch(0.505 0.213 27.518)` | `#c10007` | `oklch(0.704 0.191 22.216)` | `#ff6467` | Destructive buttons, error text            |
| `--destructive-foreground` | `oklch(0.985 0 0)`          | `#fafafa` | `oklch(0.145 0 0)`          | `#0a0a0a` | Text on destructive                        |
| `--border`                 | `oklch(0.922 0 0)`          | `#e5e5e5` | `oklch(0.269 0 0)`          | `#262626` | All borders (base layer default)           |
| `--input`                  | `oklch(0.65 0 0)`           | `#8f8f8f` | `oklch(0.5 0 0)`            | `#636363` | Input borders                              |
| `--ring`                   | `oklch(0.556 0 0)`          | `#737373` | `oklch(0.556 0 0)`          | `#737373` | Focus ring                                 |

Tailwind palette colors used directly today (not tokens): `emerald-400/500/700` for the dashboard "API Connected" pill.

### Contrast (WCAG 2.x)

Computed, not estimated: OKLCH → OKLab → linear sRGB (Ottosson matrices, clamped to gamut) → WCAG relative luminance → `(L1 + 0.05) / (L2 + 0.05)`. Semi-transparent tints (`bg-muted/40`) are resolved against `--background`; this is exact here because both colors are achromatic and Tailwind mixes in OKLab. Thresholds: 4.5 normal text, 3.0 large text and non-text UI (WCAG 1.4.3, 1.4.11).

| Pair (foreground on background)                         | Light         | Dark  | Requirement          | Result                                                                                      |
| ------------------------------------------------------- | ------------- | ----- | -------------------- | ------------------------------------------------------------------------------------------- |
| `foreground` on `background` (also card, popover)       | 19.79         | 18.96 | 4.5                  | Pass                                                                                        |
| `primary-foreground` on `primary`                       | 17.16         | 17.16 | 4.5                  | Pass                                                                                        |
| `secondary-foreground` on `secondary`                   | 16.42         | 14.48 | 4.5                  | Pass                                                                                        |
| `accent-foreground` on `accent`                         | 16.42         | 14.48 | 4.5                  | Pass                                                                                        |
| `primary` on `background` (links)                       | 17.91         | 18.96 | 4.5                  | Pass                                                                                        |
| `muted-foreground` on `background`                      | 7.80          | 7.63  | 4.5                  | Pass                                                                                        |
| `muted-foreground` on `muted`                           | 7.15          | 5.83  | 4.5                  | Pass                                                                                        |
| `muted-foreground` on `muted/40` (auth layout)          | 7.54          | 7.06  | 4.5                  | Pass                                                                                        |
| `foreground` on `muted/40`                              | 19.12         | 17.53 | 4.5                  | Pass                                                                                        |
| `destructive-foreground` on `destructive`               | 6.15          | 6.84  | 4.5                  | Pass                                                                                        |
| `destructive` on `background` (error text)              | 6.42          | 6.84  | 4.5                  | Pass                                                                                        |
| `ring` on `background` (focus indicator)                | 4.73          | 4.18  | 3.0                  | Pass                                                                                        |
| `input` on `background` (input border)                  | 3.23          | 3.30  | 3.0                  | Pass                                                                                        |
| `border` on `background` (decorative dividers)          | 1.26          | 1.31  | None when decorative | Informational                                                                               |
| `emerald-700` on `background` (status pill text, light) | 5.37          | —     | 4.5                  | Pass                                                                                        |
| `emerald-400` on `background` (status pill text, dark)  | 1.93 on white | 10.24 | 4.5                  | Pass (`dark:` follows the `.dark` class, so this color only renders on the dark background) |

Notes:

- Emerald ratios are against the solid background; the pill's `bg-emerald-500/10` tint lowers them slightly further.
- Disabled controls (`opacity-50`) are exempt from contrast requirements.
- Selection (`selection:bg-primary selection:text-primary-foreground`) uses the primary pair: 17.16.

- Dark mode uses a lighter red (`red-400`) for `--destructive` with dark text on top, because white on that red would be only 2.77.

## Typography

No custom font is loaded; the app uses Tailwind's default `--font-sans` system stack (in `tailwindcss@4.3.3`: `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', 'Noto Sans', Arial, sans-serif`, plus emoji fonts). `--font-mono` (system monospace stack) is used for error codes and request IDs in `RouteError`. `body` has `antialiased`.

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
- Phase 15 adds Hindi for public pages; the system stack's `Noto Sans` covers Devanagari on most platforms, but verify rendering before relying on it.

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

Tailwind v4 defaults; no dark-mode variants (shadows are nearly invisible on the dark background, so borders carry separation there).

| Utility     | Value                                                                | Used for                                     |
| ----------- | -------------------------------------------------------------------- | -------------------------------------------- |
| `shadow-xs` | `0 1px 2px 0 rgb(0 0 0 / 0.05)`                                      | Outline/secondary buttons, inputs, logo tile |
| `shadow-sm` | `0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)`      | Cards, primary buttons                       |
| `shadow-md` | `0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)`   | Skip link                                    |
| `shadow-lg` | `0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)` | Auth, profile and error cards; menus; sheet  |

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

Phase 15 sets 360 px as the minimum polished mobile width.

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
