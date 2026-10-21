import type { IncidentEvent as DbIncidentEvent, IncidentEventType as DbEventType } from '@prisma/client'
import { prisma } from '../db'
import { ApiError } from '../errors'
import type { IncidentEvent, IncidentEventType } from '../types'

function toApiEventType(type: DbEventType): IncidentEventType {
  return type.toLowerCase() as IncidentEventType
}

function toEvent(row: DbIncidentEvent): IncidentEvent {
  return {
    id: row.id,
    type: toApiEventType(row.type),
    message: row.message,
    actorId: row.actorId,
    createdAt: row.createdAt.toISOString(),
  }
}

async function assertIncidentInTeam(teamId: string, incidentId: string): Promise<void> {
  const incident = await prisma.incident.findFirst({ where: { id: incidentId, teamId } })
  if (!incident) throw ApiError.notFound(`No incident with id ${incidentId}.`)
}

// Append-only: there is deliberately no update/delete here. The timeline
// is the audit trail — the only way to add to it is a new row.
export async function listEvents(teamId: string, incidentId: string): Promise<IncidentEvent[]> {
  await assertIncidentInTeam(teamId, incidentId)

  const rows = await prisma.incidentEvent.findMany({
    where: { incidentId },
    orderBy: { createdAt: 'asc' },
  })

  return rows.map(toEvent)
}

export interface CreateCommentResult {
  event: IncidentEvent
  // True when this was a replay of an already-processed idempotency key —
  // the caller uses this to distinguish "200, nothing new happened" from
  // "201, a comment was actually created" without a second query.
  replayed: boolean
}

export async function createComment(
  teamId: string,
  incidentId: string,
  actorId: string,
  message: string,
  idempotencyKey?: string,
): Promise<CreateCommentResult> {
  await assertIncidentInTeam(teamId, incidentId)

  if (idempotencyKey) {
    const existing = await prisma.incidentEvent.findUnique({
      where: { incidentId_idempotencyKey: { incidentId, idempotencyKey } },
    })

    if (existing) {
      if (existing.message !== message) {
        throw ApiError.conflict('This idempotency key was already used with a different comment.')
      }
      return { event: toEvent(existing), replayed: true }
    }
  }

  const created = await prisma.incidentEvent.create({
    data: {
      incidentId,
      type: 'COMMENT',
      message,
      actorId,
      idempotencyKey,
    },
  })

  return { event: toEvent(created), replayed: false }
}
