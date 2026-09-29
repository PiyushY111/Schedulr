-- Raw migration: rules Prisma cannot express in schema.prisma.

-- At most one OWNER. A partial unique index on a constant makes concurrent signups race-safe:
-- the second insert fails with a unique violation (Prisma P2002 → 409 OWNER_EXISTS).
CREATE UNIQUE INDEX "users_single_owner" ON "users" ((true)) WHERE "role" = 'OWNER';

-- 3–30 chars of a-z, 0-9 and single hyphens, no leading/trailing hyphen. Cast to text because
-- citext's ~ operator is case-insensitive; the app lowercases before insert.
ALTER TABLE "users" ADD CONSTRAINT "users_username_format"
  CHECK ("username"::text ~ '^[a-z0-9](?:[a-z0-9]|-(?!-)){1,28}[a-z0-9]$');

ALTER TABLE "users" ADD CONSTRAINT "users_bio_length" CHECK (char_length("bio") <= 500);
