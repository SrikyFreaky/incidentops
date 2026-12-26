-- Adds new IncidentEventType values for the timeline history of
-- follow-up actions (created/completed/reopened), plus a severity-change
-- event type for Checkpoint 3. Purely additive — nothing existing is
-- altered or dropped, so this is safe to run alongside the undeclared
-- `session` table without touching it.
ALTER TYPE "IncidentEventType" ADD VALUE 'SEVERITY_CHANGED';
ALTER TYPE "IncidentEventType" ADD VALUE 'FOLLOW_UP_CREATED';
ALTER TYPE "IncidentEventType" ADD VALUE 'FOLLOW_UP_COMPLETED';
ALTER TYPE "IncidentEventType" ADD VALUE 'FOLLOW_UP_REOPENED';

-- CreateTable
CREATE TABLE "action_items" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "ownerId" TEXT,
    "dueDate" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "action_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "action_items_incidentId_idx" ON "action_items"("incidentId");

-- AddForeignKey
ALTER TABLE "action_items" ADD CONSTRAINT "action_items_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "action_items" ADD CONSTRAINT "action_items_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "action_items" ADD CONSTRAINT "action_items_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "action_items" ADD CONSTRAINT "action_items_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
