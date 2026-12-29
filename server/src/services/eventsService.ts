import { Prisma } from '@prisma/client'
import type { IncidentEvent as DbIncidentEvent, IncidentEventType as DbEventType } from '@prisma/client'
import { prisma } from '../db'
import { ApiError } from '../errors'
import type { IncidentEvent, IncidentEventType } from '../types'

function isUniqueConstraintViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
}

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
  const incident = await prisma.incident.findFirst({ where: { id: incidentId, teamId, deletedAt: null } })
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

function resolveAgainstExisting(existing: DbIncidentEvent, message: string): CreateCommentResult {
  if (existing.message !== message) {
    throw ApiError.conflict('This idempotency key was already used with a different comment.')
  }
  return { event: toEvent(existing), replayed: true }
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

    if (existing) return resolveAgainstExisting(existing, message)
  }

  try {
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
  } catch (err) {
    // Lost a race against a concurrent request using the same
    // idempotency key — the check above saw no existing row, but by the
    // time this insert ran, the other request's had already committed.
    // The unique index is the actual source of truth here; re-read what
    // it let through and resolve against that the same way the earlier
    // check would have, instead of surfacing this as a 500.
    if (idempotencyKey && isUniqueConstraintViolation(err)) {
      const existing = await prisma.incidentEvent.findUniqueOrThrow({
        where: { incidentId_idempotencyKey: { incidentId, idempotencyKey } },
      })
      return resolveAgainstExisting(existing, message)
    }
    throw err
  }
}
