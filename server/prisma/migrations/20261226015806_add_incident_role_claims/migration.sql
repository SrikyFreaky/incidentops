-- AlterEnum
ALTER TYPE "IncidentEventType" ADD VALUE 'ROLE_CLAIMED';
ALTER TYPE "IncidentEventType" ADD VALUE 'ROLE_RELEASED';

-- CreateEnum
CREATE TYPE "IncidentRoleName" AS ENUM ('COMMANDER', 'RESPONDER', 'OBSERVER');

-- CreateTable
CREATE TABLE "incident_role_claims" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "role" "IncidentRoleName" NOT NULL,
    "userId" TEXT NOT NULL,
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),

    CONSTRAINT "incident_role_claims_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "incident_role_claims" ADD CONSTRAINT "incident_role_claims_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_role_claims" ADD CONSTRAINT "incident_role_claims_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateIndex (hand-added — Prisma's schema language has no "partial
-- index" syntax). This is the constraint that actually enforces "only
-- one ACTIVE holder per incident+role": the WHERE clause means Postgres
-- only checks uniqueness among rows that are still active (released
-- claims, with releasedAt set, are excluded entirely from the
-- constraint, so claiming a role again after release is never blocked).
-- A concurrent double-claim race resolves here, at the database level —
-- two simultaneous inserts for the same incident+role, one commits, the
-- other hits this index and fails with a unique violation.
CREATE UNIQUE INDEX "incident_role_claims_active_role_key" ON "incident_role_claims"("incidentId", "role") WHERE "releasedAt" IS NULL;
