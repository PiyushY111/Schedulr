-- Phase 10 M9: the mx: patterns of the hosted MTA-STS policy (empty = no policy served yet).
ALTER TABLE "email_domains" ADD COLUMN "mta_sts_mx" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
