-- F01: two-factor sign-in. A TOTP secret (encrypted at rest) with a replay guard on the user,
-- ten single-use recovery codes (argon2id hashes), and when a session last proved a 2FA code.
-- Additive only: nullable columns and a new table.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "totp_enabled_at" TIMESTAMPTZ(3),
ADD COLUMN     "totp_last_used_step" BIGINT,
ADD COLUMN     "totp_secret_encrypted" TEXT;

-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "step_up_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "recovery_codes" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recovery_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "recovery_codes_user_id_idx" ON "recovery_codes"("user_id");

-- AddForeignKey
ALTER TABLE "recovery_codes" ADD CONSTRAINT "recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A secret and its enable time come and go together (enable writes both, disable clears both).
ALTER TABLE "users" ADD CONSTRAINT "users_totp_pair"
  CHECK (("totp_secret_encrypted" IS NULL) = ("totp_enabled_at" IS NULL));
