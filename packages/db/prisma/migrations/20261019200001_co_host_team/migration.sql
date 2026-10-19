-- Phase 13 M0: co-hosts belong to the owner who invited them; removal is soft.

ALTER TABLE "users" ADD COLUMN "team_owner_id" UUID;
ALTER TABLE "users" ADD COLUMN "deactivated_at" TIMESTAMPTZ(3);

ALTER TABLE "users"
  ADD CONSTRAINT "users_team_owner_id_fkey" FOREIGN KEY ("team_owner_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- Owners have no team owner; an active co-host always has one (deleting an owner is refused
-- while active co-hosts remain, so SET NULL only ever reaches removed ones).
ALTER TABLE "users"
  ADD CONSTRAINT "users_team_shape" CHECK (
    ("role" = 'OWNER' AND "team_owner_id" IS NULL)
    OR ("role" = 'CO_HOST' AND ("team_owner_id" IS NOT NULL OR "deactivated_at" IS NOT NULL))
  );

CREATE INDEX "users_team_owner_id_idx" ON "users" ("team_owner_id") WHERE "team_owner_id" IS NOT NULL;

CREATE TABLE "team_invites" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "email" CITEXT NOT NULL,
  "name" VARCHAR(80),
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "used_at" TIMESTAMPTZ(3),
  "revoked_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "team_invites_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "team_invites_token_hash_key" ON "team_invites" ("token_hash");
CREATE INDEX "team_invites_owner_id_idx" ON "team_invites" ("owner_id");

-- At most one open invite per (owner, email): a resend rotates it in place, a new one revokes it.
CREATE UNIQUE INDEX "team_invites_one_open" ON "team_invites" ("owner_id", "email")
  WHERE "used_at" IS NULL AND "revoked_at" IS NULL;

ALTER TABLE "team_invites"
  ADD CONSTRAINT "team_invites_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
