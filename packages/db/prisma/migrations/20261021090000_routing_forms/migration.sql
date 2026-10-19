-- Phase 13 M4: routing forms. Forms answer "where should this invitee go?": rules (first match by
-- position) send to an event type (prefilled), an https URL or a message; the fallback is required.
-- The JSON columns hold @scheduler/routing shapes; the API parses them at the boundary.

-- CreateEnum
CREATE TYPE "routing_match" AS ENUM ('ALL', 'ANY');

-- CreateEnum
CREATE TYPE "routing_target_type" AS ENUM ('EVENT_TYPE', 'EXTERNAL_URL', 'MESSAGE');

-- CreateTable
CREATE TABLE "routing_forms" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "slug" CITEXT NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" VARCHAR(2000),
    "fields" JSONB NOT NULL DEFAULT '[]',
    "fallback_target" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "routing_forms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "routing_rules" (
    "id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "match" "routing_match" NOT NULL DEFAULT 'ALL',
    "conditions" JSONB NOT NULL,
    "target" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "routing_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "routing_submissions" (
    "id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "answers" JSONB NOT NULL,
    "matched_rule_id" UUID,
    "target_type" "routing_target_type" NOT NULL,
    "target_event_type_id" UUID,
    "token_hash" TEXT,
    "booking_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "routing_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "routing_forms_owner_id_slug_key" ON "routing_forms"("owner_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "routing_rules_form_id_position_key" ON "routing_rules"("form_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "routing_submissions_token_hash_key" ON "routing_submissions"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "routing_submissions_booking_id_key" ON "routing_submissions"("booking_id");

-- CreateIndex
CREATE INDEX "routing_submissions_form_id_created_at_idx" ON "routing_submissions"("form_id", "created_at");

-- AddForeignKey
ALTER TABLE "routing_forms" ADD CONSTRAINT "routing_forms_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routing_rules" ADD CONSTRAINT "routing_rules_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "routing_forms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routing_submissions" ADD CONSTRAINT "routing_submissions_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "routing_forms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routing_submissions" ADD CONSTRAINT "routing_submissions_matched_rule_id_fkey" FOREIGN KEY ("matched_rule_id") REFERENCES "routing_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "routing_submissions" ADD CONSTRAINT "routing_submissions_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Raw checks (Prisma cannot model them): the public slug format, and the JSON shapes the API
-- relies on before it parses them.
ALTER TABLE "routing_forms"
  ADD CONSTRAINT "routing_forms_slug_format" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length("slug") <= 60),
  ADD CONSTRAINT "routing_forms_fields_array" CHECK (jsonb_typeof("fields") = 'array'),
  ADD CONSTRAINT "routing_forms_fallback_object" CHECK (jsonb_typeof("fallback_target") = 'object');

ALTER TABLE "routing_rules"
  ADD CONSTRAINT "routing_rules_conditions_array" CHECK (jsonb_typeof("conditions") = 'array'),
  ADD CONSTRAINT "routing_rules_target_object" CHECK (jsonb_typeof("target") = 'object');

ALTER TABLE "routing_submissions"
  ADD CONSTRAINT "routing_submissions_answers_object" CHECK (jsonb_typeof("answers") = 'object');
