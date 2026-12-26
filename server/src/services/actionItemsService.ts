import type { ActionItem as DbActionItem } from '@prisma/client'
import { prisma } from '../db'
import { ApiError } from '../errors'
import type { ActionItem } from '../types'

function toActionItem(row: DbActionItem): ActionItem {
  return {
    id: row.id,
    incidentId: row.incidentId,
    title: row.title,
    ownerId: row.ownerId,
    dueDate: row.dueDate ? row.dueDate.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

async function assertIncidentInTeam(teamId: string, incidentId: string): Promise<void> {
  const incident = await prisma.incident.findFirst({ where: { id: incidentId, teamId } })
  if (!incident) throw ApiError.notFound(`No incident with id ${incidentId}.`)
}

export async function listActionItems(teamId: string, incidentId: string): Promise<ActionItem[]> {
  await assertIncidentInTeam(teamId, incidentId)

  const rows = await prisma.actionItem.findMany({
    where: { incidentId },
    // Deterministic order: creation time, then id as a tiebreaker for
    // rows created in the same millisecond (seeded test data, mostly).
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })

  return rows.map(toActionItem)
}

export interface CreateActionItemInput {
  title: string
  ownerId?: string
  dueDate?: Date
}

export async function createActionItem(
  teamId: string,
  incidentId: string,
  actorId: string,
  input: CreateActionItemInput,
): Promise<ActionItem> {
  await assertIncidentInTeam(teamId, incidentId)

  if (input.ownerId) {
    const ownerMembership = await prisma.teamMembership.findUnique({
      where: { teamId_userId: { teamId, userId: input.ownerId } },
    })
    if (!ownerMembership) {
      throw ApiError.badRequest('The owner must be a member of this team.')
    }
  }

  const created = await prisma.$transaction(async (tx) => {
    const item = await tx.actionItem.create({
      data: {
        incidentId,
        teamId,
        title: input.title,
        ownerId: input.ownerId,
        dueDate: input.dueDate,
        createdById: actorId,
      },
    })

    await tx.incidentEvent.create({
      data: {
        incidentId,
        type: 'FOLLOW_UP_CREATED',
        message: `Follow-up added: ${item.title}`,
        actorId,
      },
    })

    return item
  })

  return toActionItem(created)
}

async function findActionItemOrThrow(
  teamId: string,
  incidentId: string,
  actionItemId: string,
): Promise<DbActionItem> {
  await assertIncidentInTeam(teamId, incidentId)

  const item = await prisma.actionItem.findFirst({ where: { id: actionItemId, incidentId, teamId } })
  if (!item) throw ApiError.notFound(`No follow-up with id ${actionItemId}.`)
  return item
}

// Completing an already-completed item (or reopening an already-open
// one) is a no-op, not an error — repeating the same action from a
// retried request or a second click should never fail or double up the
// timeline with a second FOLLOW_UP_COMPLETED/REOPENED event.
export async function completeActionItem(
  teamId: string,
  incidentId: string,
  actionItemId: string,
  actorId: string,
): Promise<ActionItem> {
  const existing = await findActionItemOrThrow(teamId, incidentId, actionItemId)
  if (existing.completedAt) return toActionItem(existing)

  const updated = await prisma.$transaction(async (tx) => {
    const item = await tx.actionItem.update({
      where: { id: actionItemId },
      data: { completedAt: new Date() },
    })

    await tx.incidentEvent.create({
      data: {
        incidentId,
        type: 'FOLLOW_UP_COMPLETED',
        message: `Follow-up completed: ${item.title}`,
        actorId,
      },
    })

    return item
  })

  return toActionItem(updated)
}

export async function reopenActionItem(
  teamId: string,
  incidentId: string,
  actionItemId: string,
  actorId: string,
): Promise<ActionItem> {
  const existing = await findActionItemOrThrow(teamId, incidentId, actionItemId)
  if (!existing.completedAt) return toActionItem(existing)

  const updated = await prisma.$transaction(async (tx) => {
    const item = await tx.actionItem.update({
      where: { id: actionItemId },
      data: { completedAt: null },
    })

    await tx.incidentEvent.create({
      data: {
        incidentId,
        type: 'FOLLOW_UP_REOPENED',
        message: `Follow-up reopened: ${item.title}`,
        actorId,
      },
    })

    return item
  })

  return toActionItem(updated)
}
