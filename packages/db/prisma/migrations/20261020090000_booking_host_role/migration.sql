-- Phase 13 M1: who a booking's host is to it. Its own migration, like every new enum.

CREATE TYPE "booking_host_role" AS ENUM ('ORGANIZER', 'HOST');
