-- Phase 13 M2: who hosts a COLLECTIVE or ROUND_ROBIN event (the owner or their co-hosts; the API
-- checks team membership). Priority and weight are for round robin (M3).

CREATE TABLE "host_assignments" (
  "event_type_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "priority" INTEGER NOT NULL DEFAULT 2,
  "weight" INTEGER NOT NULL DEFAULT 100,
  "last_assigned_at" TIMESTAMPTZ(3),
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "host_assignments_pkey" PRIMARY KEY ("event_type_id", "user_id"),
  CONSTRAINT "host_assignments_priority" CHECK ("priority" BETWEEN 1 AND 3),
  CONSTRAINT "host_assignments_weight" CHECK ("weight" BETWEEN 1 AND 1000)
);

CREATE INDEX "host_assignments_user_id_idx" ON "host_assignments" ("user_id");

ALTER TABLE "host_assignments"
  ADD CONSTRAINT "host_assignments_event_type_id_fkey" FOREIGN KEY ("event_type_id")
  REFERENCES "event_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "host_assignments"
  ADD CONSTRAINT "host_assignments_user_id_fkey" FOREIGN KEY ("user_id")
  REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
