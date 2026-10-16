# Calendar import check (`.ics`)

Every booking email carries an `.ics` file, and the confirmation page links to the same file.
Calendar clients decide on their own what to do with it:

- the **UID** decides whether a file updates an existing event or adds a new one;
- the **SEQUENCE** decides which version wins;
- **METHOD** is `REQUEST` for a new or moved booking and `CANCEL` for a cancellation.

Automated tests already check that two parsers (`ical.js` and `node-ical`) read the same UID,
SEQUENCE, times and METHOD (`packages/integrations/src/ical/__tests__/ics-parser-compat.test.ts`).
This check covers what tests cannot: how the real clients behave. Run it once per release that
changes `packages/integrations/src/ical/`, and whenever a client update is suspected.

## Files

Use either source:

- **Fixtures** (fixed times, no setup):
  `packages/integrations/src/ical/__tests__/__fixtures__/{create,reschedule,cancel}.ics`.
  The tests regenerate them. After an intended change, review the diff and commit them.
- **Real emails** (`pnpm dev`, Mailpit on <http://localhost:8025>):
  1. Book a time on your own page.
  2. Reschedule it from the manage link in the email.
  3. Cancel it.
  4. Save the three `meeting.ics` attachments.

The three files share one UID. Their SEQUENCE goes 0 → 1 → 2, and the last one is a
`METHOD:CANCEL`. The create file is on Monday 2026-10-05 04:30–05:00 UTC; the reschedule
moves it to Tuesday 2026-10-06 09:00–09:30 UTC.

## Steps (per client)

1. Import **create**. The event must appear at the right local time for the client's zone.
   For example, in `Asia/Kolkata` 04:30 UTC is 10:00–10:30.
2. Import **reschedule**. The same event must **move** to the new time. It must not be
   duplicated.
3. Import **cancel**. The event must be removed or marked cancelled. No copy may be left behind.
4. Check that the summary, location and description are unmangled. The summary contains `;`,
   `,` and `"` on purpose.

Import paths:

| Client                 | How to import                                                                           |
| ---------------------- | --------------------------------------------------------------------------------------- |
| Google Calendar (web)  | Settings → Import & export → Import (or open the attachment in Gmail → Add to calendar) |
| Outlook (web)          | Calendar → Add calendar → Upload from file (or open the attachment in Outlook mail)     |
| Apple Calendar (macOS) | File → Import…, or double-click the file                                                |

Known client behaviour to note, not to fix:

- Google's file import ignores `METHOD:CANCEL` and does not delete events. Cancellations reach
  Google users through the email invitation (open it in Gmail) or through the owner's connected
  calendar (the calendar writer).
- Outlook may ask to accept the update. Accepting must replace the event.

## Results

Fill in one row per client and run, with the date, the client version and ✅/❌ plus a note.

| Date | Client                 | Version | Create at correct time | Reschedule updates (no duplicate) | Cancel removes / marks | Text intact | Notes |
| ---- | ---------------------- | ------- | ---------------------- | --------------------------------- | ---------------------- | ----------- | ----- |
|      | Google Calendar (web)  |         |                        |                                   |                        |             |       |
|      | Outlook (web)          |         |                        |                                   |                        |             |       |
|      | Apple Calendar (macOS) |         |                        |                                   |                        |             |       |

A ❌ blocks the phase exit. Open an issue with the file and a screenshot, and link it in Notes.
