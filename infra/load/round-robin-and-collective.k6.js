/* global __ENV, __VU, __ITER -- k6 runtime globals */
// Phase 13 M7: 30 virtual users book a round-robin event and a collective event at the same time
// for 2 minutes. Run against a deployed copy, never production during the day:
//
//   k6 run -e BASE_URL=https://api.example.com -e USERNAME=priya \
//     -e ROUND_ROBIN_SLUG=pool -e COLLECTIVE_SLUG=team-intro \
//     infra/load/round-robin-and-collective.k6.js
//
// Then run against that database:
//   infra/load/double-booked-hosts.sql  — must return no rows (no host holds two overlapping
//                                         active bookings, whatever the event)
//   infra/load/assignment-shares.sql    — each round-robin host's share next to its weight
//
// From one machine every booking comes from one IP, so most get 429 after the per-IP booking
// limit (10 per 10 minutes); those count as expected answers. Locally, `-e SPREAD_IPS=1` gives
// each virtual user its own X-Forwarded-For address (the API trusts one proxy hop), so the
// bookings really race; never use it against a deployed copy. 409 SLOT_TAKEN (someone else won
// the time) is expected too. Anything 5xx fails the run.
import { check } from 'k6';
import http from 'k6/http';

const BASE_URL = __ENV.BASE_URL ?? 'http://localhost:3100';
const USERNAME = __ENV.USERNAME ?? 'priya';
const ROUND_ROBIN_SLUG = __ENV.ROUND_ROBIN_SLUG ?? 'pool';
const COLLECTIVE_SLUG = __ENV.COLLECTIVE_SLUG ?? 'team-intro';
const TIME_ZONE = __ENV.TIME_ZONE ?? 'Asia/Kolkata';
const DURATION_MIN = Number(__ENV.DURATION_MIN ?? '30');
const SPREAD_IPS = __ENV.SPREAD_IPS === '1';
const DAY_MS = 24 * 60 * 60 * 1000;

export const options = {
  vus: 30,
  duration: '2m',
  thresholds: {
    'http_req_duration{name:slots}': ['p(95)<300'],
    // Multi-host bookings take every host's lock and check each host: a little more than one.
    'http_req_duration{name:book}': ['p(95)<1000'],
    checks: ['rate>0.99'],
  },
};

const day = (offsetDays) => new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);
const api = (path) => `${BASE_URL}/api/v1/public/${path}`;
const EXPECTED_BOOK = new Set([201, 409, 429]);

/** One documentation-range address per virtual user (RFC 5737), when SPREAD_IPS is on. */
const forwardedFor = () =>
  SPREAD_IPS ? { 'X-Forwarded-For': `198.51.100.${String(__VU % 250)}` } : {};

export default function multiHost() {
  // Half the users on each event, so both kinds contend for the same hosts at once.
  const slug = __VU % 2 === 0 ? ROUND_ROBIN_SLUG : COLLECTIVE_SLUG;
  const slots = http.get(
    api(`${USERNAME}/${slug}/slots?from=${day(1)}&to=${day(8)}&tz=${TIME_ZONE}`),
    { headers: forwardedFor(), tags: { name: 'slots' } },
  );
  check(slots, { 'slots answered (200 or 429)': (r) => r.status === 200 || r.status === 429 });
  if (slots.status !== 200) return;

  // Spread the users over the first few times so several bookings race for each.
  const open = slots.json('data.days').flatMap((d) => d.slots);
  const pick = open[(__VU + __ITER) % Math.min(open.length, 4)];
  if (pick === undefined) return;

  const id = `${String(__VU)}-${String(__ITER)}-${String(Date.now())}`;
  const book = http.post(
    api(`bookings/${USERNAME}/${slug}`),
    JSON.stringify({
      startUtc: pick.start,
      durationMin: DURATION_MIN,
      timeZone: TIME_ZONE,
      form: { name: `Load ${id}`, email: `load-${id}@example.test` },
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': `k6-${id}-pad`,
        ...forwardedFor(),
      },
      tags: { name: 'book' },
    },
  );
  check(book, { 'book answered (201, 409 or 429)': (r) => EXPECTED_BOOK.has(r.status) });
}
