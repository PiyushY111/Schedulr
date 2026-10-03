-- CreateEnum
CREATE TYPE "email_status" AS ENUM ('QUEUED', 'SENDING', 'DEFERRED', 'SENT', 'BOUNCED', 'COMPLAINED', 'FAILED', 'SUPPRESSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "email_category" AS ENUM ('ACCOUNT', 'TRANSACTIONAL', 'REMINDER');

-- CreateEnum
CREATE TYPE "email_event_type" AS ENUM ('QUEUED', 'SUPPRESSED', 'SENDING', 'DEFERRED', 'SENT', 'BOUNCED_SYNC', 'BOUNCED_ASYNC', 'COMPLAINED', 'FAILED', 'CANCELLED', 'UNSUBSCRIBED', 'THROTTLED', 'REQUEUED');

-- CreateEnum
CREATE TYPE "suppression_reason" AS ENUM ('HARD_BOUNCE', 'COMPLAINT', 'UNSUBSCRIBE', 'MANUAL');

-- CreateEnum
CREATE TYPE "suppression_scope" AS ENUM ('ALL', 'REMINDER');

-- CreateEnum
CREATE TYPE "email_issue" AS ENUM ('BOUNCED', 'COMPLAINED', 'SUPPRESSED', 'FAILED');

-- CreateEnum
CREATE TYPE "scheduled_job_type" AS ENUM ('REMINDER_INVITEE', 'REMINDER_OWNER');

-- CreateEnum
CREATE TYPE "scheduled_job_status" AS ENUM ('SCHEDULED', 'DONE', 'CANCELLED', 'MISSED');

-- AlterTable
ALTER TABLE "event_type_settings" ADD COLUMN     "remind_invitee" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "remind_owner" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "reminder_offsets_min" INTEGER[] DEFAULT ARRAY[1440, 60]::INTEGER[];

-- AlterTable (hand-edited: convert the Phase 6 boolean in place instead of drop + add, so a
-- flagged booking keeps its flag as BOUNCED, the only issue Phase 6 could have meant)
ALTER TABLE "bookings" ADD COLUMN     "email_issue_at" TIMESTAMPTZ(3),
ALTER COLUMN "email_issue" DROP DEFAULT,
ALTER COLUMN "email_issue" DROP NOT NULL,
ALTER COLUMN "email_issue" TYPE "email_issue"
  USING (CASE WHEN "email_issue" THEN 'BOUNCED'::"email_issue" END);

-- CreateTable
CREATE TABLE "email_messages" (
    "id" UUID NOT NULL,
    "message_id_hdr" TEXT NOT NULL,
    "to_email" CITEXT NOT NULL,
    "to_name" TEXT,
    "from_email" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "category" "email_category" NOT NULL,
    "template_key" TEXT NOT NULL,
    "dedupe_key" TEXT,
    "status" "email_status" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3),
    "first_attempt_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),
    "last_response" TEXT,
    "mx_host" TEXT,
    "html_body" TEXT,
    "text_body" TEXT,
    "ics_method" TEXT,
    "booking_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "email_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_events" (
    "id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "type" "email_event_type" NOT NULL,
    "detail" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "suppressions" (
    "id" UUID NOT NULL,
    "email" CITEXT NOT NULL,
    "scope" "suppression_scope" NOT NULL,
    "reason" "suppression_reason" NOT NULL,
    "source_message_id" UUID,
    "detail" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "suppressions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_domains" (
    "id" UUID NOT NULL,
    "domain" CITEXT NOT NULL,
    "return_path_domain" TEXT NOT NULL,
    "dkim_selector" TEXT NOT NULL,
    "encrypted_dkim_key" TEXT NOT NULL,
    "dkim_public_key" TEXT NOT NULL,
    "ed25519_selector" TEXT,
    "encrypted_ed25519_key" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "warmup_started_at" TIMESTAMPTZ(3),
    "checks" JSONB,
    "checked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_domains_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduled_jobs" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "job_id" TEXT NOT NULL,
    "type" "scheduled_job_type" NOT NULL,
    "offset_minutes" INTEGER NOT NULL,
    "run_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "scheduled_job_status" NOT NULL DEFAULT 'SCHEDULED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "scheduled_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_messages_message_id_hdr_key" ON "email_messages"("message_id_hdr");

-- CreateIndex
CREATE UNIQUE INDEX "email_messages_dedupe_key_key" ON "email_messages"("dedupe_key");

-- CreateIndex
CREATE INDEX "email_messages_booking_id_idx" ON "email_messages"("booking_id");

-- CreateIndex
CREATE INDEX "email_messages_to_email_idx" ON "email_messages"("to_email");

-- CreateIndex
CREATE INDEX "email_messages_status_next_attempt_at_idx" ON "email_messages"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "email_events_message_id_created_at_idx" ON "email_events"("message_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "suppressions_email_scope_key" ON "suppressions"("email", "scope");

-- CreateIndex
CREATE UNIQUE INDEX "email_domains_domain_key" ON "email_domains"("domain");

-- CreateIndex
CREATE UNIQUE INDEX "scheduled_jobs_job_id_key" ON "scheduled_jobs"("job_id");

-- CreateIndex
CREATE INDEX "scheduled_jobs_status_run_at_idx" ON "scheduled_jobs"("status", "run_at");

-- CreateIndex
CREATE INDEX "scheduled_jobs_booking_id_idx" ON "scheduled_jobs"("booking_id");

-- AddForeignKey
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_events" ADD CONSTRAINT "email_events_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "email_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_jobs" ADD CONSTRAINT "scheduled_jobs_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
