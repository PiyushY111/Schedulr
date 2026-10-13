-- Phase 10 M7: delivery alerts get their own category (never deferred by warm-up, kept out of
-- delivery stats like TEST mail).
ALTER TYPE "email_category" ADD VALUE IF NOT EXISTS 'ALERT';
