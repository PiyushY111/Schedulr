-- Phase 13 M0: co-hosts. A new enum value cannot be used in the transaction that adds it, so it
-- gets its own migration.

ALTER TYPE "user_role" ADD VALUE IF NOT EXISTS 'CO_HOST';
