-- Phase 13 M7: each round-robin host's share of an event's active bookings next to the share its
-- weight asks for (the M3 fairness target: within ±10 points over enough bookings). Set the
-- event's slug in the first CTE; the k6 run defaults to `pool`.
WITH event AS (
  SELECT id FROM event_types WHERE slug = 'pool' AND deleted_at IS NULL LIMIT 1
),
weights AS (
  SELECT h.user_id, h.weight, sum(h.weight) OVER () AS total_weight
  FROM host_assignments h JOIN event ON h.event_type_id = event.id
  WHERE h.active
),
counts AS (
  SELECT b.host_id AS user_id, count(*) AS bookings, sum(count(*)) OVER () AS total_bookings
  FROM bookings b JOIN event ON b.event_type_id = event.id
  WHERE b.status IN ('CONFIRMED', 'PENDING')
  GROUP BY b.host_id
)
SELECT u.email,
       w.weight,
       round(100.0 * w.weight / w.total_weight, 1) AS target_pct,
       coalesce(c.bookings, 0) AS bookings,
       round(100.0 * coalesce(c.bookings, 0) / nullif(max(c.total_bookings) OVER (), 0), 1) AS actual_pct
FROM weights w
JOIN users u ON u.id = w.user_id
LEFT JOIN counts c ON c.user_id = w.user_id
ORDER BY w.weight DESC, u.email;
