# @scheduler/cache

Redis keys and helpers shared by the API and the worker (Phase 4 decision D4).

- `invalidateAvailability(redis, ownerId)` bumps `avail:ver:{ownerId}`. Every cached slots entry
  embeds the version in its key, so a bump makes all of that owner's entries unreachable. They
  expire through their TTL, so there is no `SCAN` and no delete.
- Call it after any write that changes what an owner can be booked for: event types and settings,
  schedules, rules, overrides and preferences (Phase 4), busy imports (Phase 5) and bookings (Phase 6).
