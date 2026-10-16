-- Phase 10 M0: notification templates, Web Push, preferences, feedback, email tooling tables.
-- Raw rules Prisma cannot express are in the next migration (*_notifications_constraints).

-- CreateEnum
CREATE TYPE "notification_trigger" AS ENUM ('BOOKING_CONFIRMED', 'BOOKING_RESCHEDULED', 'BOOKING_CANCELLED', 'REMINDER', 'FOLLOW_UP', 'RESCHEDULE_REQUESTED');

-- CreateEnum
CREATE TYPE "notification_audience" AS ENUM ('INVITEE', 'OWNER');

-- CreateEnum
CREATE TYPE "feedback_mode" AS ENUM ('BUILTIN', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "dkim_key_status" AS ENUM ('PENDING_DNS', 'ACTIVE', 'RETIRING', 'RETIRED');

-- CreateEnum
CREATE TYPE "alert_severity" AS ENUM ('WARNING', 'CRITICAL');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "booking_token_purpose" ADD VALUE 'FEEDBACK';
ALTER TYPE "booking_token_purpose" ADD VALUE 'RESCHEDULE_REQUEST';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "booking_event_type" ADD VALUE 'RESCHEDULE_REQUESTED';
ALTER TYPE "booking_event_type" ADD VALUE 'NO_SHOW_UPDATED';
ALTER TYPE "booking_event_type" ADD VALUE 'LOCATION_UPDATED';
ALTER TYPE "booking_event_type" ADD VALUE 'EMAIL_RESENT';
ALTER TYPE "booking_event_type" ADD VALUE 'FEEDBACK_RECEIVED';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "email_event_type" ADD VALUE 'TEMPLATE_FALLBACK';
ALTER TYPE "email_event_type" ADD VALUE 'OPENED';
ALTER TYPE "email_event_type" ADD VALUE 'CLICKED';

-- AlterEnum
ALTER TYPE "scheduled_job_type" ADD VALUE 'FOLLOW_UP';

-- AlterTable
ALTER TABLE "event_type_settings" ADD COLUMN     "feedback_mode" "feedback_mode" NOT NULL DEFAULT 'BUILTIN',
ADD COLUMN     "feedback_url" VARCHAR(2048),
ADD COLUMN     "follow_up_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "follow_up_offset_min" INTEGER NOT NULL DEFAULT 60;

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "reschedule_requested_from_id" UUID;

-- AlterTable
ALTER TABLE "email_messages" ADD COLUMN     "body_purged_at" TIMESTAMPTZ(3),
ADD COLUMN     "priority" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "provider_group" TEXT,
ADD COLUMN     "raw_headers" TEXT,
ADD COLUMN     "resent_from_id" UUID,
ADD COLUMN     "tracking_enabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "email_domains" ADD COLUMN     "mta_sts_mode" TEXT NOT NULL DEFAULT 'testing',
ADD COLUMN     "mta_sts_policy_id" TEXT,
ADD COLUMN     "warmup_schedule" JSONB;

-- CreateTable
CREATE TABLE "notification_templates" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "trigger" "notification_trigger" NOT NULL,
    "audience" "notification_audience" NOT NULL,
    "event_type_id" UUID,
    "subject" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "user_agent" VARCHAR(300),
    "failure_count" INTEGER NOT NULL DEFAULT 0,
    "last_success_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "user_id" UUID NOT NULL,
    "channels" JSONB NOT NULL,
    "agenda_enabled" BOOLEAN NOT NULL DEFAULT true,
    "agenda_local_time" TEXT NOT NULL DEFAULT '07:30',
    "agenda_skip_empty" BOOLEAN NOT NULL DEFAULT true,
    "weekly_enabled" BOOLEAN NOT NULL DEFAULT true,
    "weekly_weekday" INTEGER NOT NULL DEFAULT 1,
    "weekly_local_time" TEXT NOT NULL DEFAULT '08:00',
    "email_tracking" JSONB NOT NULL DEFAULT '{}',
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "booking_feedback" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" VARCHAR(2000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_links" (
    "id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "index" INTEGER NOT NULL,
    "url" TEXT NOT NULL,

    CONSTRAINT "email_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_daily_stats" (
    "date" DATE NOT NULL,
    "provider_group" TEXT NOT NULL,
    "category" "email_category" NOT NULL,
    "queued" INTEGER NOT NULL DEFAULT 0,
    "sent" INTEGER NOT NULL DEFAULT 0,
    "delivered" INTEGER NOT NULL DEFAULT 0,
    "deferred" INTEGER NOT NULL DEFAULT 0,
    "bounced" INTEGER NOT NULL DEFAULT 0,
    "complained" INTEGER NOT NULL DEFAULT 0,
    "opened" INTEGER NOT NULL DEFAULT 0,
    "clicked" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "email_daily_stats_pkey" PRIMARY KEY ("date","provider_group","category")
);

-- CreateTable
CREATE TABLE "email_alerts" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "severity" "alert_severity" NOT NULL,
    "detail" JSONB NOT NULL,
    "opened_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notified_at" TIMESTAMPTZ(3),
    "resolved_at" TIMESTAMPTZ(3),

    CONSTRAINT "email_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dkim_keys" (
    "id" UUID NOT NULL,
    "domain_id" UUID NOT NULL,
    "selector" TEXT NOT NULL,
    "public_key" TEXT NOT NULL,
    "encrypted_private_key" TEXT NOT NULL,
    "status" "dkim_key_status" NOT NULL DEFAULT 'PENDING_DNS',
    "activated_at" TIMESTAMPTZ(3),
    "retire_after" TIMESTAMPTZ(3),
    "retired_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dkim_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dmarc_reports" (
    "id" UUID NOT NULL,
    "org_name" TEXT NOT NULL,
    "report_id" TEXT NOT NULL,
    "domain" CITEXT NOT NULL,
    "begin_at" TIMESTAMPTZ(3) NOT NULL,
    "end_at" TIMESTAMPTZ(3) NOT NULL,
    "policy" JSONB NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dmarc_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dmarc_records" (
    "id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "source_ip" INET NOT NULL,
    "count" INTEGER NOT NULL,
    "disposition" TEXT NOT NULL,
    "dkim_result" TEXT NOT NULL,
    "spf_result" TEXT NOT NULL,
    "header_from" TEXT NOT NULL,

    CONSTRAINT "dmarc_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notification_templates_owner_id_trigger_audience_idx" ON "notification_templates"("owner_id", "trigger", "audience");

-- CreateIndex
CREATE INDEX "notification_templates_event_type_id_idx" ON "notification_templates"("event_type_id");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");

-- CreateIndex
CREATE INDEX "push_subscriptions_user_id_idx" ON "push_subscriptions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "booking_feedback_booking_id_key" ON "booking_feedback"("booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "email_links_message_id_index_key" ON "email_links"("message_id", "index");

-- CreateIndex
CREATE INDEX "email_alerts_key_resolved_at_idx" ON "email_alerts"("key", "resolved_at");

-- CreateIndex
CREATE UNIQUE INDEX "dkim_keys_domain_id_selector_key" ON "dkim_keys"("domain_id", "selector");

-- CreateIndex
CREATE INDEX "dmarc_reports_domain_begin_at_idx" ON "dmarc_reports"("domain", "begin_at");

-- CreateIndex
CREATE UNIQUE INDEX "dmarc_reports_org_name_report_id_key" ON "dmarc_reports"("org_name", "report_id");

-- CreateIndex
CREATE INDEX "dmarc_records_report_id_idx" ON "dmarc_records"("report_id");

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_reschedule_requested_from_id_fkey" FOREIGN KEY ("reschedule_requested_from_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_resent_from_id_fkey" FOREIGN KEY ("resent_from_id") REFERENCES "email_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_templates" ADD CONSTRAINT "notification_templates_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_templates" ADD CONSTRAINT "notification_templates_event_type_id_fkey" FOREIGN KEY ("event_type_id") REFERENCES "event_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_feedback" ADD CONSTRAINT "booking_feedback_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_links" ADD CONSTRAINT "email_links_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "email_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dkim_keys" ADD CONSTRAINT "dkim_keys_domain_id_fkey" FOREIGN KEY ("domain_id") REFERENCES "email_domains"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dmarc_records" ADD CONSTRAINT "dmarc_records_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "dmarc_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

