# Schedulr design brief for the remaining product

This is a handoff brief for redesigning the rest of Schedulr to match its current public theme. Work in the existing React app. Keep the product's behavior, routes, data, and access rules intact while improving its visual design and usability.

The visual reference is the **implemented** landing, privacy, terms, login, and sign-up experience. Its styles live in [`apps/web/src/components/marketing/public-site.css`](apps/web/src/components/marketing/public-site.css). Inspect those pages in the app before designing another screen. The older [`docs/architecture/design-tokens.md`](docs/architecture/design-tokens.md) describes the global component tokens, but the scoped public styles are the source of truth for this redesign's appearance.

## Scope

Design and implement the remaining routes, including their loading, empty, error, disabled, and success states. Start with shared foundations, then apply them by workflow so the result feels like one product.

| Area                      | Routes and views                                                                                                      | Design goal                                                                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner home                | `/app`                                                                                                                | Clear daily overview, upcoming meetings, useful actions, and calm status cards.                                                                |
| Calendar and availability | `/app/calendar`, `/app/availability`, `/app/availability/:scheduleId`, `/app/availability/preview`                    | Make time grids, working hours, overrides, vacations, and availability easy to scan and edit.                                                  |
| Meetings                  | `/app/bookings`, `/app/event-types`, `/app/event-types/:id`                                                           | Cohesive lists, filters, detail drawers, and editor forms.                                                                                     |
| Sharing and groups        | `/app/links`, `/app/polls/:id`                                                                                        | Clear link states, poll choices, vote results, and finalization.                                                                               |
| Account and integrations  | `/app/integrations`, `/app/settings/*`                                                                                | Readable settings hierarchy, consistent forms, clear save feedback, and careful destructive actions.                                           |
| Email administration      | `/app/email/*`                                                                                                        | Dense information that stays legible: overview, delivery log, message detail, suppressions, and domain status. These routes remain admin-only. |
| Guest booking             | `/:username`, `/:username/:eventSlug`, `/:username/:eventSlug/book`, `/booking/:uid/confirmed`, `/manage/:token`      | A welcoming, mobile-first path from host profile to confirmation, reschedule, or cancellation.                                                 |
| Special guest links       | `/l/:token`, `/l/:token/book`, `/q/:token`, `/p/:token`, `/p/:token/v/:editToken`, `/f/:token`, `/unsubscribe/:token` | Apply the same guest experience to one-time links, shared times, group polls, feedback, and unsubscribe.                                       |
| Remaining account states  | `/auth/forgot`, `/auth/reset`, `/auth/verify`                                                                         | Match the existing redesigned auth shell; refine only each page's content and states.                                                          |
| Fallbacks                 | 404, route errors, loading screens                                                                                    | Make recovery paths clear and visually consistent.                                                                                             |

The following screens are **already designed**. Keep their layout and appearance as the reference: `/`, `/privacy`, `/terms`, `/auth/login`, and `/auth/signup`. Their source includes [`landing.tsx`](apps/web/src/routes/public/landing.tsx), [`legal.tsx`](apps/web/src/routes/public/legal.tsx), [`auth-layout.tsx`](apps/web/src/app/layouts/auth-layout.tsx), and the CSS above. Do not replace their copy or rebuild their layout. Shared token work must preserve how they look in light and dark mode.

For the current route inventory and product behavior, read [`apps/web/src/app/router.tsx`](apps/web/src/app/router.tsx), [`docs/architecture/screens.md`](docs/architecture/screens.md), and [`docs/architecture/user-flows.md`](docs/architecture/user-flows.md). Let the live code settle any disagreement with these documents.

## Visual direction

Schedulr is a thoughtful scheduling tool. It should feel calm, warm, capable, and human. The public theme uses warm paper, deep ink, a confident blue for actions, and quiet sage surfaces for reassurance. It combines generous breathing room with precise calendars and forms. Carry that character into the application without turning working screens into sparse marketing pages.

- Use **Manrope Variable**, already self-hosted in `packages/ui/src/styles/globals.css`. Headlines have close tracking and clear hierarchy. Body text should be comfortable to read; operational data should favor clarity over tiny captions.
- Use the existing Schedulr calendar mark and wordmark. Use `lucide-react` for supporting icons with a consistent stroke and size. Icons support labels; they rarely replace them.
- Prefer solid surfaces, hairline borders, a few soft color fields, and restrained depth. The public booking preview and small calendar illustrations show the tone. Do not add stock imagery, decorative dashboards, loud gradients, glass effects, or invented testimonials and numbers.
- Favor straightforward, warm language: “Make room in your day,” “You’re booked,” and “A little less planning.” Keep instructions and errors direct. Avoid making claims the product cannot verify.

### Color reference

These are the currently implemented public values, not a proposed new palette. Use semantic roles in components, then map those roles to these values. Do not scatter hex values throughout route components.

| Role                | Light     | Dark      | Use                                        |
| ------------------- | --------- | --------- | ------------------------------------------ |
| Page paper          | `#faf9f6` | `#171b19` | Main canvas                                |
| Raised surface      | `#ffffff` | `#202622` | Cards, forms, sheets                       |
| Primary ink         | `#20251f` | `#f2f3ea` | Headings and body text                     |
| Secondary ink       | `#676b65` | `#b1b8ad` | Supporting text and metadata               |
| Hairline            | `#e3e5dd` | `#394138` | Dividers and card borders                  |
| Action blue         | `#3454d6` | `#9bacff` | Main buttons, links, selected dates, focus |
| Blue wash           | `#eaf0ff` | `#252f4c` | Selected or informative surfaces           |
| Sage wash           | `#eaf0df` | `#293326` | Gentle emphasis, context panels            |
| Text on action blue | `#ffffff` | `#161d33` | Primary button text                        |

Use the existing semantic destructive and success colors from `packages/ui/src/styles/tokens.css` for errors and confirmations. Check contrast in both themes. Color must not be the only way to convey booking status, conflicts, warnings, selection, or failed delivery.

### Type, space, shape, and motion

| Element             | Guidance                                                                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App page title      | About 30–36 px on desktop and 26–30 px on mobile; weight near 600–700. One clear `h1` per page.                                                                       |
| Section title       | About 20–24 px, with a short description when the screen is complex.                                                                                                  |
| Body and forms      | 14–16 px. Labels should remain visible above fields. Do not use placeholders as labels.                                                                               |
| Metadata            | Usually 12–13 px; smaller labels only where they remain legible and pass contrast.                                                                                    |
| Spacing             | A 4 px base scale. Use about 24–32 px within sections and 48–64 px between major sections on desktop; reduce steadily on mobile.                                      |
| Width               | Keep reading text narrow, but let calendars and data tables use the available content width. Owner content should sit comfortably beside the existing 256 px sidebar. |
| Corners             | About 6–10 px for controls, 10–14 px for cards and sheets, full radius for avatars and status pills.                                                                  |
| Borders and shadows | Use a 1 px hairline for structure. Reserve soft shadows for raised overlays and cards that need separation.                                                           |
| Motion              | Simple hover, focus, opening, and confirmation transitions of roughly 150–200 ms. Honor `prefers-reduced-motion`. Avoid animated layout shifts in scheduling tasks.   |

## UI rules for the rest of the system

1. **Owner shell:** Keep the present sidebar, mobile drawer, role-based navigation, and theme toggle behavior. Bring the wordmark, spacing, active state, dividers, and content header into the new theme. The app shell should be compact enough for daily work. Admin links stay visible only to admins.
2. **Guest shell:** Give booking and invitee pages a light, distraction-free frame. Reuse the brand, paper/surface colors, and footer tone without copying the landing page's full marketing navigation. The host and meeting should remain the focus.
3. **Primary actions:** One obvious primary action per view or section. Secondary actions use an outline or quiet text treatment. Dangerous actions require the existing confirmation flow and a distinct destructive style.
4. **Forms:** Keep visible labels, helpful hints, validation beside the relevant field, a form-level error where needed, pending states, and a clear saved state. Preserve current field names, schemas, API behavior, bot checks, and OAuth flows.
5. **Cards and lists:** Use spacing and borders to group related information. Avoid a card around every sentence. Dense tables need meaningful headers, readable row height, clear hover/focus, sorting/filter affordances where they already exist, and responsive alternatives on small screens.
6. **Calendars and time choices:** Show selected, available, unavailable, pending, blocked, and conflicted times distinctly using text or icons as well as color. Preserve time-zone labels and 12/24-hour preferences. Keep keyboard access and the existing scheduling rules.
7. **Feedback:** Loading skeletons should match the final layout. Empty states explain what is missing and offer the next useful action. Errors explain recovery. Toasts supplement inline feedback; they should not be the only place a form failure is shown.
8. **Overlays:** Drawers, menus, dialogs, and popovers use the same surface, border, type, and focus treatment. Preserve focus management, Escape behavior, and mobile fit.

## Screen-specific priorities

- **Dashboard:** Let today's meetings and next actions lead. Stats are supporting information. Make unverified email and sync warnings visible without overwhelming the day.
- **Calendar and availability:** Make the time scale, current day, selected range, and busy blocks easy to understand at a glance. The controls for day/week/month, schedule selection, overrides, and preview need consistent placement.
- **Bookings:** Make status, date/time, attendee, and event type easy to compare. The detail drawer should keep actions and message history understandable.
- **Event types:** Give the list a scannable title/duration/status pattern. In the editor, group settings into meaningful sections and make unsaved changes and validation obvious.
- **Settings:** Use a stable sub-navigation. Profile, security, preferences, notification templates, and scheduling rules should share the same field rhythm and confirmation pattern.
- **Guest flow:** Prioritize the host identity, meeting title, duration, location, time zone, calendar, and available time choices. On the form, show only relevant questions and guests. The final confirmation should say exactly what happened and how to add or change the meeting.
- **Polls and one-time links:** Clearly explain whether a vote/link can still be used, whether a choice is tentative or confirmed, and what the invitee can do next.
- **Email admin:** Keep technical logs practical. Status, timestamp, recipient, and failure reason should scan quickly; use monospace only for identifiers and diagnostic values.

## Implementation boundaries

- Work inside the existing `apps/web` and `packages/ui` architecture. Reuse shared components where they fit, and improve shared primitives when repeated views require it. Do not rewrite the router, authentication, API contracts, or scheduling logic for visual reasons.
- The finished public pages use scoped `.public-site` styles. You may extract shared design tokens or add a scoped product theme for remaining routes. If you change global tokens or shared components, visually recheck the five finished pages in both light and dark mode so their appearance stays intact.
- Support the existing `light`, `dark`, and `system` theme modes. Preserve the current theme toggle and the no-flash startup behavior.
- Preserve responsive behavior at least at 320, 390, 768, 1024, and 1440 px. No horizontal scrolling on ordinary screens. Tables and complex calendars may use an intentional, labeled local scroll area when necessary.
- Preserve semantic HTML, heading order, keyboard focus, accessible names, labels, error announcements, sufficient contrast, and reduced-motion support. Keep touch controls comfortably sized.
- Do not remove features, fields, filters, controls, permissions, validation, or content to simplify a design. No fabricated sample bookings or user data should appear in a real owner or guest screen.

## Definition of done

The remaining pages form a coherent visual system with the finished public pages. Every listed route has purposeful light and dark states, sensible mobile behavior, and clear loading/empty/error states. The real workflows still work: sign-in, booking, rescheduling, polls, calendar editing, settings, and admin access. Run the web app's type check, lint, build, and relevant tests; inspect representative screens in a browser at desktop and mobile widths and audit accessibility. Verify the five finished pages have not regressed.
