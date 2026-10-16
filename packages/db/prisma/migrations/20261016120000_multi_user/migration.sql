-- Multi-user (2026-10-16): anyone can sign up; each account owns its own scheduling page.

-- Every account is an OWNER of its own page, so "at most one OWNER" no longer holds.
DROP INDEX IF EXISTS "users_single_owner";

-- The operator flag (admin-only areas: the Email section, Bull Board, delivery alerts).
ALTER TABLE "users" ADD COLUMN "is_admin" BOOLEAN NOT NULL DEFAULT false;

-- Before this migration the only account was the operator: keep their access.
UPDATE "users" SET "is_admin" = true;
