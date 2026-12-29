import { Prisma } from '@prisma/client'
import type {
  IncidentRoleClaim as DbRoleClaim,
  IncidentRoleName as DbRoleName,
} from '@prisma/client'
import { prisma } from '../db'
import { ApiError } from '../errors'
import type { IncidentRoleClaim, IncidentRoleName } from '../types'

function toDbRole(role: IncidentRoleName): DbRoleName {
  return role.toUpperCase() as DbRoleName
}

function toApiRole(role: DbRoleName): IncidentRoleName {
  return role.toLowerCase() as IncidentRoleName
}

function toClaim(row: DbRoleClaim): IncidentRoleClaim {
  return {
    role: toApiRole(row.role),
    userId: row.userId,
    claimedAt: row.claimedAt.toISOString(),
  }
}

function isUniqueConstraintViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
}

async function assertIncidentInTeam(teamId: string, incidentId: string): Promise<void> {
  const incident = await prisma.incident.findFirst({ where: { id: incidentId, teamId, deletedAt: null } })
  if (!incident) throw ApiError.notFound(`No incident with id ${incidentId}.`)
}

function observerConflictMessage(role: DbRoleName): string {
  if (role === 'OBSERVER') {
    return 'Release your active commander/responder role before claiming observer.'
  }
  return 'Release your active observer role before claiming commander or responder.'
}

export async function listRoleClaims(teamId: string, incidentId: string): Promise<IncidentRoleClaim[]> {
  await assertIncidentInTeam(teamId, incidentId)

  const rows = await prisma.incidentRoleClaim.findMany({
    where: { incidentId, releasedAt: null },
  })

  return rows.map(toClaim)
}

export interface ClaimRoleResult {
  claim: IncidentRoleClaim
  // True when this call didn't create anything — the caller already held
  // this exact role, so re-claiming it is a no-op rather than an error.
  alreadyHeld: boolean
}

export async function claimRole(
  teamId: string,
  incidentId: string,
  role: IncidentRoleName,
  userId: string,
): Promise<ClaimRoleResult> {
  const dbRole = toDbRole(role)

  // Deliberately attempt the insert first rather than checking-then-
  // inserting for the *same-role* case — a check-then-insert has a race
  // window between the two steps where two simultaneous requests could
  // both pass the check. The database's partial unique index is the
  // actual source of truth for that case: it lets exactly one concurrent
  // insert through and rejects the other, which is what we then
  // interpret below.
  //
  // The *cross-role* observer-exclusivity check can't lean on a DB
  // constraint the same way (no partial unique index spans roles, per
  // the explicit decision not to add a one-role-per-user index) — so
  // instead this whole transaction opens with a Postgres advisory lock
  // scoped to (incidentId, userId). That serializes this specific user's
  // concurrent claim attempts on this specific incident: a second
  // simultaneous claim (e.g. commander, while an observer claim from the
  // same user is in flight) waits for the first to commit, then its
  // conflict check sees the already-committed row. Different users, or
  // the same user claiming non-conflicting roles (commander + responder),
  // aren't serialized against each other by this — the lock key includes
  // userId, so it only ever blocks a user against their own other
  // in-flight claims on this incident.
  try {
    const created = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${incidentId}), hashtext(${userId}))`

      const incident = await tx.incident.findFirst({ where: { id: incidentId, teamId, deletedAt: null } })
      if (!incident) throw ApiError.notFound(`No incident with id ${incidentId}.`)
      if (incident.status === 'RESOLVED') {
        throw ApiError.conflict('Cannot claim a role on a resolved incident.')
      }

      const conflictingRoles: DbRoleName[] = dbRole === 'OBSERVER' ? ['COMMANDER', 'RESPONDER'] : ['OBSERVER']
      const conflicting = await tx.incidentRoleClaim.findFirst({
        where: { incidentId, userId, releasedAt: null, role: { in: conflictingRoles } },
      })
      if (conflicting) {
        throw ApiError.conflict(observerConflictMessage(dbRole))
      }

      const claim = await tx.incidentRoleClaim.create({
        data: { incidentId, role: dbRole, userId },
      })
      await tx.incidentEvent.create({
        data: { incidentId, type: 'ROLE_CLAIMED', message: `Claimed ${role}`, actorId: userId },
      })
      return claim
    })

    return { claim: toClaim(created), alreadyHeld: false }
  } catch (err) {
    if (err instanceof ApiError) throw err
    if (!isUniqueConstraintViolation(err)) throw err

    const existing = await prisma.incidentRoleClaim.findFirst({
      where: { incidentId, role: dbRole, releasedAt: null },
    })

    // Re-claiming a role you already hold is a no-op, not an error —
    // matches the idempotent-retry pattern already established for
    // comment posting in Day 8.
    if (existing && existing.userId === userId) {
      return { claim: toClaim(existing), alreadyHeld: true }
    }

    throw ApiError.conflict(`The ${role} role is already claimed.`)
  }
}

export async function releaseRole(
  teamId: string,
  incidentId: string,
  role: IncidentRoleName,
  actingUserId: string,
  actingIsAdmin: boolean,
): Promise<IncidentRoleClaim> {
  await assertIncidentInTeam(teamId, incidentId)
  const dbRole = toDbRole(role)

  // The *latest* claim row, active or not — distinguishes "this role has
  // never been claimed" (404, no row at all) from "it was claimed and
  // already released" (409, a row exists but there's nothing left to
  // release). Only the former existed as a case before; released-then-
  // released-again used to 404 identically to never-claimed, which hid a
  // real double-release behind the same status code as a different bug.
  const latest = await prisma.incidentRoleClaim.findFirst({
    where: { incidentId, role: dbRole },
    orderBy: { claimedAt: 'desc' },
  })
  if (!latest) throw ApiError.notFound(`No one currently holds the ${role} role.`)
  if (latest.releasedAt !== null) {
    throw ApiError.conflict(`The ${role} role has already been released.`)
  }

  if (latest.userId !== actingUserId && !actingIsAdmin) {
    throw ApiError.forbidden('Only the role holder or a team admin can release this role.')
  }

  const released = await prisma.$transaction(async (tx) => {
    const updated = await tx.incidentRoleClaim.update({
      where: { id: latest.id },
      data: { releasedAt: new Date() },
    })
    await tx.incidentEvent.create({
      data: { incidentId, type: 'ROLE_RELEASED', message: `Released ${role}`, actorId: actingUserId },
    })
    return updated
  })

  return toClaim(released)
}
