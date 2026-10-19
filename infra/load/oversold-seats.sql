-- Phase 12 M6: after the k6 run (group-seats.k6.js), every group session must hold at most its
-- seat limit, and its counter must match its active attendees. Expect zero rows.
SELECT b.id,
       b.seat_limit,
       b.seats_taken,
       count(a.id) FILTER (WHERE a.status IN ('CONFIRMED', 'PENDING')) AS active_attendees
FROM bookings b
LEFT JOIN attendees a ON a.booking_id = b.id
WHERE b.seat_limit IS NOT NULL
GROUP BY b.id, b.seat_limit, b.seats_taken
HAVING b.seats_taken > b.seat_limit
    OR count(a.id) FILTER (WHERE a.status IN ('CONFIRMED', 'PENDING')) > b.seat_limit
    OR count(a.id) FILTER (WHERE a.status IN ('CONFIRMED', 'PENDING')) <> b.seats_taken;
