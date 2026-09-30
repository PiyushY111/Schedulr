-- Owner booking search (Phase 6 M8): `ILIKE '%q%'` on attendee name and email. Trigram GIN
-- indexes serve infix matches; email is citext, so its index is on the text value.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "attendees_name_trgm" ON "attendees" USING gin ("name" gin_trgm_ops);
CREATE INDEX "attendees_email_trgm" ON "attendees" USING gin (("email"::text) gin_trgm_ops);
