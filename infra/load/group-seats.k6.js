/* global __ENV, __VU, __ITER -- k6 runtime globals */
// Phase 12 M6: k6 smoke for group events — 50 virtual users read a group event's slots and try
// to join its first open time. Run against a deployed copy, never production during the day:
//
//   k6 run -e BASE_URL=https://api.example.com -e USERNAME=priya -e EVENT_SLUG=workshop \
//     infra/load/group-seats.k6.js
//
// Then run infra/load/oversold-seats.sql against that database: it must return no rows.
// From one machine every join comes from one IP, so most joins get 429 after the per-IP booking
// limit (10 per 10 minutes); those count as expected answers, not failures. 409 SEATS_FULL and
// SLOT_TAKEN are expected too. Anything 5xx fails the run.
import { check } from 'k6';
import http from 'k6/http';

const BASE_URL = __ENV.BASE_URL ?? 'http://localhost:3100';
const USERNAME = __ENV.USERNAME ?? 'priya';
const EVENT_SLUG = __ENV.EVENT_SLUG ?? 'workshop';
const TIME_ZONE = __ENV.TIME_ZONE ?? 'Asia/Kolkata';
const DURATION_MIN = Number(__ENV.DURATION_MIN ?? '60');
const DAY_MS = 24 * 60 * 60 * 1000;

export const options = {
  vus: 50,
  duration: '1m',
  thresholds: {
    // The Phase 15 load-test target; cached slot reads measured ~5 ms p95 locally (Phase 4).
    'http_req_duration{name:slots}': ['p(95)<300'],
    'http_req_duration{name:join}': ['p(95)<800'],
    checks: ['rate>0.99'],
  },
};

const day = (offsetDays) => new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);
const api = (path) => `${BASE_URL}/api/v1/public/${path}`;
const EXPECTED_JOIN = new Set([201, 409, 429]);

export default function groupSeats() {
  const slots = http.get(
    api(`${USERNAME}/${EVENT_SLUG}/slots?from=${day(1)}&to=${day(8)}&tz=${TIME_ZONE}`),
    { tags: { name: 'slots' } },
  );
  check(slots, { 'slots answered (200 or 429)': (r) => r.status === 200 || r.status === 429 });
  if (slots.status !== 200) return;

  // Full sessions are left out of the slots, so the first time listed still has a seat.
  const [open] = slots.json('data.days').flatMap((d) => d.slots);
  if (open === undefined) return;

  const id = `${String(__VU)}-${String(__ITER)}-${String(Date.now())}`;
  const join = http.post(
    api(`bookings/${USERNAME}/${EVENT_SLUG}`),
    JSON.stringify({
      startUtc: open.start,
      durationMin: DURATION_MIN,
      timeZone: TIME_ZONE,
      form: { name: `Load ${id}`, email: `load-${id}@example.test` },
    }),
    {
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `k6-${id}-pad` },
      tags: { name: 'join' },
    },
  );
  check(join, { 'join answered (201, 409 or 429)': (r) => EXPECTED_JOIN.has(r.status) });
}
