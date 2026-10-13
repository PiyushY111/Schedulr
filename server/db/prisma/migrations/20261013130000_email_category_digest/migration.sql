-- Phase 10 M5: the owner's daily agenda and weekly summary get their own category (lowest
-- delivery priority, never blocked by a reminder unsubscribe).
ALTER TYPE "email_category" ADD VALUE IF NOT EXISTS 'DIGEST';
