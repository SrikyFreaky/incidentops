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
  const incident = await prisma.incident.findFirst({ where: { id: incidentId, teamId } })
  if (!incident) throw ApiError.notFound(`No incident with id ${incidentId}.`)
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
  await assertIncidentInTeam(teamId, incidentId)
  const dbRole = toDbRole(role)

  // Deliberately attempt the insert first rather than checking-then-
  // inserting — a check-then-insert has a race window between the two
  // steps where two simultaneous requests could both pass the check. The
  // database's partial unique index is the actual source of truth: it
  // lets exactly one concurrent insert through and rejects the other,
  // which is what we then interpret below.
  try {
    const created = await prisma.$transaction(async (tx) => {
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

  const existing = await prisma.incidentRoleClaim.findFirst({
    where: { incidentId, role: dbRole, releasedAt: null },
  })
  if (!existing) throw ApiError.notFound(`No one currently holds the ${role} role.`)

  if (existing.userId !== actingUserId && !actingIsAdmin) {
    throw ApiError.forbidden('Only the role holder or a team admin can release this role.')
  }

  const released = await prisma.$transaction(async (tx) => {
    const updated = await tx.incidentRoleClaim.update({
      where: { id: existing.id },
      data: { releasedAt: new Date() },
    })
    await tx.incidentEvent.create({
      data: { incidentId, type: 'ROLE_RELEASED', message: `Released ${role}`, actorId: actingUserId },
    })
    return updated
  })

  return toClaim(released)
}
