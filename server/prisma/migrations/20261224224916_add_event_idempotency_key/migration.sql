-- AlterTable
ALTER TABLE "incident_events" ADD COLUMN "idempotencyKey" TEXT;

-- CreateIndex
-- Postgres treats multiple NULLs as distinct in a unique index, so this
-- only constrains rows that actually supply an idempotency key (user-
-- posted comments) — system-generated events (CREATED/STATUS_CHANGED)
-- keep a null key and never collide with each other.
CREATE UNIQUE INDEX "incident_events_incidentId_idempotencyKey_key" ON "incident_events"("incidentId", "idempotencyKey");
