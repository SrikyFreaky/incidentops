import type { Incident as DbIncident, IncidentStatus as DbStatus, Severity as DbSeverity } from '@prisma/client'
import { prisma } from '../db'
import { ApiError } from '../errors'
import { isTransitionAllowed } from '../incidentRules'
import type { Incident, IncidentStatus, NewIncidentInput, Severity } from '../types'

const DEFAULT_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 100

// Shared by status and severity changes on the same incident, so a
// concurrent status change and severity change on the same incident also
// serialize against each other, not just against themselves — simplest
// correct behavior, at the cost of blocking two logically-unrelated
// writes on each other for the duration of one short transaction.
const INCIDENT_MUTATION_LOCK_NAMESPACE = 'incident-mutation'

export interface ListIncidentsParams {
  limit?: number
  cursor?: string
  status?: IncidentStatus
  severity?: Severity
}

export interface ListIncidentsResult {
  items: Incident[]
  nextCursor: string | null
}

function toApiSeverity(severity: DbSeverity): Severity {
  return severity.toLowerCase() as Severity
}

function toDbSeverity(severity: Severity): DbSeverity {
  return severity.toUpperCase() as DbSeverity
}

function toApiStatus(status: DbStatus): IncidentStatus {
  return status.toLowerCase() as IncidentStatus
}

function toDbStatus(status: IncidentStatus): DbStatus {
  return status.toUpperCase() as DbStatus
}

function toIncident(row: DbIncident): Incident {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    severity: toApiSeverity(row.severity),
    status: toApiStatus(row.status),
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    // Deterministic from the two timestamps already on the row — not
    // stored separately, so it can never drift out of sync with them.
    // Null until resolved: an open incident's duration isn't "over" yet.
    // Clamped at 0: `createdAt` is the database's own clock
    // (`DEFAULT CURRENT_TIMESTAMP`), but `resolvedAt` is set from the
    // app server's clock (`new Date()` in `changeIncidentStatus`) — two
    // different clocks that can disagree by a millisecond or two, which
    // on a very fast resolve (same millisecond, in practice only ever
    // seen in tests) can otherwise come out slightly negative. A
    // negative duration is never meaningful, so clamping is the honest
    // fix for the symptom; the actual root cause (two clock sources for
    // what's conceptually one elapsed-time measurement) is a real,
    // pre-existing inconsistency this didn't introduce and doesn't fully
    // resolve.
    durationMs: row.resolvedAt ? Math.max(0, row.resolvedAt.getTime() - row.createdAt.getTime()) : null,
  }
}

function encodeCursor(seq: bigint): string {
  return Buffer.from(seq.toString(), 'utf8').toString('base64url')
}

function decodeCursor(cursor: string): bigint {
  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8')
    return BigInt(decoded)
  } catch {
    throw ApiError.badRequest('Invalid pagination cursor.')
  }
}

export async function listIncidents(
  teamId: string,
  { limit, cursor, status, severity }: ListIncidentsParams,
  viewerId: string,
): Promise<ListIncidentsResult> {
  const pageSize = Math.min(limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE)
  const afterSeq = cursor ? decodeCursor(cursor) : null

  const rows = await prisma.incident.findMany({
    where: {
      teamId,
      deletedAt: null,
      ...(status ? { status: toDbStatus(status) } : {}),
      ...(severity ? { severity: toDbSeverity(severity) } : {}),
      ...(afterSeq !== null ? { seq: { lt: afterSeq } } : {}),
    },
    // Scoped to this one viewer's own claims, not a general roles
    // fetch — the list view only needs a yes/no per row to decide
    // whether to show status-change controls that would otherwise be a
    // guaranteed 403 for an active observer.
    include: {
      roleClaims: {
        where: { userId: viewerId, role: 'OBSERVER', releasedAt: null },
        select: { id: true },
      },
    },
    orderBy: { seq: 'desc' },
    take: pageSize + 1,
  })

  const hasMore = rows.length > pageSize
  const page = rows.slice(0, pageSize)
  const last = page[page.length - 1]

  return {
    items: page.map((row) => ({
      ...toIncident(row),
      viewerIsActiveObserver: row.roleClaims.length > 0,
    })),
    nextCursor: hasMore && last ? encodeCursor(last.seq) : null,
  }
}

export async function createIncident(
  teamId: string,
  createdById: string,
  input: NewIncidentInput,
): Promise<Incident> {
  // First real transaction: the incident row and its initial "created"
  // timeline event either both land or neither does. Without this, a
  // crash between the two inserts would leave an incident with no audit
  // trail of how it came to exist.
  const incident = await prisma.$transaction(async (tx) => {
    const created = await tx.incident.create({
      data: {
        teamId,
        createdById,
        title: input.title,
        description: input.description,
        severity: toDbSeverity(input.severity),
      },
    })

    await tx.incidentEvent.create({
      data: {
        incidentId: created.id,
        type: 'CREATED',
        message: `Incident reported: ${created.title}`,
        actorId: createdById,
      },
    })

    return created
  })

  return toIncident(incident)
}

// Every lookup is scoped by teamId, not just id — this is what stops a
// signed-in member of Team A from reading or modifying Team B's incident
// by guessing/reusing a UUID. Membership in *some* team is not the same
// as membership in *this* incident's team.
export async function getIncidentOrThrow(teamId: string, id: string): Promise<Incident> {
  const incident = await prisma.incident.findFirst({ where: { id, teamId, deletedAt: null } })
  if (!incident) throw ApiError.notFound(`No incident with id ${id}.`)
  return toIncident(incident)
}

// The read-check-write used to happen outside any lock: two concurrent
// requests could both read the same `currentStatus`, both see the
// transition as valid, and both write — producing two STATUS_CHANGED
// events (one of them describing a transition that, by the time it
// landed, was no longer the real one) or racing to resolve/reopen past
// each other. Opening the transaction with an advisory lock scoped to
// this incident serializes those attempts: the second one waits for the
// first to commit, then re-reads the now-current status under the same
// lock, so it either sees a legal transition from the *new* state or
// correctly gets the same conflict a sequential retry would have gotten.
export async function changeIncidentStatus(
  teamId: string,
  id: string,
  status: IncidentStatus,
  actorId: string,
): Promise<Incident> {
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${INCIDENT_MUTATION_LOCK_NAMESPACE}), hashtext(${id}))`

    const existing = await tx.incident.findFirst({ where: { id, teamId, deletedAt: null } })
    if (!existing) throw ApiError.notFound(`No incident with id ${id}.`)

    const currentStatus = toApiStatus(existing.status)
    if (!isTransitionAllowed(currentStatus, status)) {
      throw ApiError.conflict(`Cannot move an incident from ${currentStatus} to ${status}.`)
    }

    const incident = await tx.incident.update({
      where: { id },
      data: {
        status: toDbStatus(status),
        resolvedAt: status === 'resolved' ? new Date() : null,
      },
    })

    await tx.incidentEvent.create({
      data: {
        incidentId: id,
        type: 'STATUS_CHANGED',
        message: `Status changed from ${currentStatus} to ${status}`,
        actorId,
      },
    })

    return incident
  })

  return toIncident(updated)
}

// Same race, same fix, as changeIncidentStatus above — the no-op check
// (re-submitting the currently-selected severity) now also happens under
// the lock, so a concurrent duplicate request sees the already-applied
// change and no-ops instead of racing to create a second SEVERITY_CHANGED
// event.
export async function changeIncidentSeverity(
  teamId: string,
  id: string,
  severity: Severity,
  actorId: string,
): Promise<Incident> {
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${INCIDENT_MUTATION_LOCK_NAMESPACE}), hashtext(${id}))`

    const existing = await tx.incident.findFirst({ where: { id, teamId, deletedAt: null } })
    if (!existing) throw ApiError.notFound(`No incident with id ${id}.`)

    const currentSeverity = toApiSeverity(existing.severity)
    // Same-value is a no-op: no update, and critically no duplicate
    // SEVERITY_CHANGED event — re-submitting the form with the current
    // value already selected shouldn't pollute the timeline.
    if (currentSeverity === severity) return existing

    const incident = await tx.incident.update({
      where: { id },
      data: { severity: toDbSeverity(severity) },
    })

    await tx.incidentEvent.create({
      data: {
        incidentId: id,
        type: 'SEVERITY_CHANGED',
        message: `Severity changed from ${currentSeverity} to ${severity}`,
        actorId,
      },
    })

    return incident
  })

  return toIncident(updated)
}

// Soft-delete: sets deletedAt/deletedById instead of removing the row, so
// the timeline/role-claim/follow-up history survives. The conditional
// `deletedAt: null` in the `where` clause doubles as the race guard for a
// double-archive — two concurrent archive attempts can't both affect a
// row, since the second one's `updateMany` simply matches nothing once
// the first has committed, and repeat-archive-after-archive genuinely
// has nothing left to match either way. Both land on the same 404 a
// never-existed id would, which is also this project's choice for
// "archive something already archived" (see README).
export async function archiveIncident(teamId: string, id: string, archivedById: string): Promise<void> {
  const result = await prisma.incident.updateMany({
    where: { id, teamId, deletedAt: null },
    data: { deletedAt: new Date(), deletedById: archivedById },
  })
  if (result.count === 0) throw ApiError.notFound(`No incident with id ${id}.`)
}
