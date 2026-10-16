# Roadmap

Planned after launch, in roughly this order. What gets built first depends on what users ask for.

## Group events and sharing

- Group events with a seat limit per time.
- Bookings that need the host's approval, approved or declined from the email.
- Embeds for other websites: inline, popup and a floating button (script under 10 KB).
- QR codes and generated link previews (Open Graph images) per event.

## Teams

- Co-hosts with their own calendars and availability.
- Collective events (everyone must be free) and round-robin events (spread across hosts by weight).
- Routing forms that send invitees to the right event based on their answers.
- Recurring bookings (a weekly series books only if every date is free) and waitlists.

## Automation and developers

- Workflows: send an email or reminder when something happens, with run history.
- Outgoing webhooks with signed payloads, a delivery log and redelivery.
- API keys with scopes and a public API.
- Cookie-free analytics: bookings over time, busiest hours, funnel, no-show rates, CSV export.

## Polish

- Custom branding and a custom domain per account.
- Hindi alongside English.
- A full WCAG 2.2 AA accessibility pass and performance budgets in CI.
- Data export and import, two-factor sign-in (TOTP) and an audit log.
- A disaster-recovery runbook tested with a full restore, and a public status page.
