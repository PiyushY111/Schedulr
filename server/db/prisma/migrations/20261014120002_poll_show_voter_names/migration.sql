-- Phase 11 M4: the owner chooses whether voters see each other's names on the public poll.
ALTER TABLE "polls" ADD COLUMN "show_voter_names" BOOLEAN NOT NULL DEFAULT true;
