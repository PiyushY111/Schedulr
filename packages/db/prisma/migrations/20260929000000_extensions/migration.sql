-- Raw migration: extensions Prisma does not manage.
-- btree_gist: Phase 6 exclusion constraint on active bookings per host (tstzrange overlap).
CREATE EXTENSION IF NOT EXISTS btree_gist;
-- citext: Phase 2 case-insensitive email and username columns.
CREATE EXTENSION IF NOT EXISTS citext;
