-- Phase 12 M0: new enum values only. PostgreSQL cannot use an enum value in the transaction that
-- added it, and Prisma runs each migration in one transaction, so the indexes and checks that
-- name these values live in the next migration.

CREATE TYPE "attendee_status" AS ENUM ('CONFIRMED', 'PENDING', 'CANCELLED', 'DECLINED', 'EXPIRED');

ALTER TYPE "event_kind" ADD VALUE 'GROUP';

ALTER TYPE "booking_status" ADD VALUE 'DECLINED';
ALTER TYPE "booking_status" ADD VALUE 'EXPIRED';

ALTER TYPE "booking_event_type" ADD VALUE 'ATTENDEE_ADDED';
ALTER TYPE "booking_event_type" ADD VALUE 'ATTENDEE_CANCELLED';
ALTER TYPE "booking_event_type" ADD VALUE 'ATTENDEE_MOVED';
