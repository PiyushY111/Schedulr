-- CreateEnum
CREATE TYPE "booking_status" AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED', 'RESCHEDULED');

-- CreateEnum
CREATE TYPE "question_type" AS ENUM ('SHORT_TEXT', 'LONG_TEXT', 'EMAIL', 'PHONE', 'SINGLE_SELECT', 'MULTI_SELECT', 'CHECKBOX', 'NUMBER');

-- CreateEnum
CREATE TYPE "booking_token_purpose" AS ENUM ('MANAGE', 'ICS');

-- CreateEnum
CREATE TYPE "booking_event_type" AS ENUM ('CREATED', 'RESCHEDULED', 'CANCELLED', 'NOTE_UPDATED', 'CALENDAR_SYNCED', 'CALENDAR_FAILED', 'EMAIL_SENT', 'EMAIL_FAILED');

-- CreateTable
CREATE TABLE "questions" (
    "id" UUID NOT NULL,
    "event_type_id" UUID NOT NULL,
    "type" "question_type" NOT NULL,
    "label" VARCHAR(200) NOT NULL,
    "help_text" VARCHAR(500),
    "options" TEXT[],
    "required" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bookings" (
    "id" UUID NOT NULL,
    "uid" TEXT NOT NULL,
    "event_type_id" UUID NOT NULL,
    "host_id" UUID NOT NULL,
    "status" "booking_status" NOT NULL DEFAULT 'CONFIRMED',
    "start_utc" TIMESTAMPTZ(3) NOT NULL,
    "end_utc" TIMESTAMPTZ(3) NOT NULL,
    "invitee_time_zone" TEXT NOT NULL,
    "duration_min" INTEGER NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "location" JSONB NOT NULL DEFAULT 'null',
    "meeting_url" TEXT,
    "external_event_id" TEXT,
    "ics_uid" TEXT NOT NULL,
    "ics_sequence" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "idempotency_key" TEXT,
    "request_hash" TEXT,
    "rescheduled_from_id" UUID,
    "reschedule_count" INTEGER NOT NULL DEFAULT 0,
    "cancel_reason" VARCHAR(1000),
    "cancelled_by" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "owner_notes" VARCHAR(5000),
    "email_issue" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendees" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "email" CITEXT NOT NULL,
    "is_guest" BOOLEAN NOT NULL DEFAULT false,
    "time_zone" TEXT,
    "no_show" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "attendees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "answers" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "value" JSONB NOT NULL,
    "label_snapshot" VARCHAR(200) NOT NULL,

    CONSTRAINT "answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_tokens" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "purpose" "booking_token_purpose" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_events" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "type" "booking_event_type" NOT NULL,
    "actor" TEXT NOT NULL,
    "detail" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "domain_events" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "domain_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "questions_event_type_id_position_idx" ON "questions"("event_type_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_uid_key" ON "bookings"("uid");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_idempotency_key_key" ON "bookings"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_rescheduled_from_id_key" ON "bookings"("rescheduled_from_id");

-- CreateIndex
CREATE INDEX "bookings_host_id_start_utc_idx" ON "bookings"("host_id", "start_utc");

-- CreateIndex
CREATE INDEX "bookings_host_id_status_start_utc_idx" ON "bookings"("host_id", "status", "start_utc");

-- CreateIndex
CREATE INDEX "bookings_ics_uid_idx" ON "bookings"("ics_uid");

-- CreateIndex
CREATE INDEX "bookings_event_type_id_start_utc_idx" ON "bookings"("event_type_id", "start_utc");

-- CreateIndex
CREATE INDEX "attendees_email_idx" ON "attendees"("email");

-- CreateIndex
CREATE UNIQUE INDEX "attendees_booking_id_email_key" ON "attendees"("booking_id", "email");

-- CreateIndex
CREATE UNIQUE INDEX "answers_booking_id_question_id_key" ON "answers"("booking_id", "question_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_tokens_token_hash_key" ON "booking_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "booking_tokens_booking_id_purpose_idx" ON "booking_tokens"("booking_id", "purpose");

-- CreateIndex
CREATE INDEX "booking_events_booking_id_created_at_idx" ON "booking_events"("booking_id", "created_at");

-- CreateIndex
CREATE INDEX "domain_events_published_at_created_at_idx" ON "domain_events"("published_at", "created_at");

-- AddForeignKey
ALTER TABLE "questions" ADD CONSTRAINT "questions_event_type_id_fkey" FOREIGN KEY ("event_type_id") REFERENCES "event_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_event_type_id_fkey" FOREIGN KEY ("event_type_id") REFERENCES "event_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_host_id_fkey" FOREIGN KEY ("host_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_rescheduled_from_id_fkey" FOREIGN KEY ("rescheduled_from_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendees" ADD CONSTRAINT "attendees_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "answers" ADD CONSTRAINT "answers_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "answers" ADD CONSTRAINT "answers_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_tokens" ADD CONSTRAINT "booking_tokens_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

