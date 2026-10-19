-- Phase 13 M2/M3: multi-host event kinds. New enum values get their own migration (they cannot be
-- used in the transaction that adds them).

ALTER TYPE "event_kind" ADD VALUE IF NOT EXISTS 'COLLECTIVE';
ALTER TYPE "event_kind" ADD VALUE IF NOT EXISTS 'ROUND_ROBIN';
