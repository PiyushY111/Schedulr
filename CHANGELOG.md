# Changelog

## v2.0.0 — unreleased

Phase 12: group events, approvals and embeds. Release steps: `docs/runbooks/v2-release.md`.

### Added

- **Group events.** An event can take up to 2–500 people per time. Invitees see how many seats
  are left, each attendee cancels or reschedules on their own, and the owner sees every attendee
  in the booking drawer. Seats can't be oversold, even with many people booking at once.
- **Approvals.** An event can ask the owner to approve each booking. The request holds the time,
  the owner approves or declines in one click from the email or from the Pending tab (one at a time
  or in bulk), and unanswered requests expire after 1–168 hours (24 by default).
- **Embeds.** One script (`/embed/v1/embed.js`, about 3.4 KB gzipped) puts a booking page on any
  website, inline, as a popup or as a floating badge. Only booking pages on the embed site can be
  framed. Host pages get a `booking.completed` event with no personal data. See `docs/api/embed.md`.
- **Share & embed panel.** Copy the link (with UTM tags), download a QR code, build an embed
  snippet and preview it. Shared links get a generated preview image on the Cloudflare Pages
  setup (`docs/api/share.md`).

### Changed

- The attendee email index allows a cancelled attendee to join the same session again.
- The main site's CSP allows framing the embed site (for the panel's preview).

### Fixed

- The embed popup now really hides when closed (Esc, the close button or the backdrop). Before,
  its own `display:flex` style kept the backdrop visible.
