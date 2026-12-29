import { Prisma } from '@prisma/client'
import { prisma } from '../db'
import { ApiError } from '../errors'

export interface Team {
  id: string
  name: string
  createdAt: string
  role: 'ADMIN' | 'MEMBER'
}

export async function createTeam(name: string, creatorUserId: string): Promise<Team> {
  // Creating the team and making its creator an admin member are one
  // unit of work — a team that exists with no members (or vice versa)
  // isn't a valid state to ever observe, even transiently.
  const team = await prisma.$transaction(async (tx) => {
    const created = await tx.team.create({ data: { name } })
    await tx.teamMembership.create({
      data: { teamId: created.id, userId: creatorUserId, role: 'ADMIN' },
    })
    return created
  })

  return { id: team.id, name: team.name, createdAt: team.createdAt.toISOString(), role: 'ADMIN' }
}

export async function listTeamsForUser(userId: string): Promise<Team[]> {
  const memberships = await prisma.teamMembership.findMany({
    where: { userId },
    include: { team: true },
    orderBy: { createdAt: 'asc' },
  })

  return memberships.map((m) => ({
    id: m.team.id,
    name: m.team.name,
    createdAt: m.team.createdAt.toISOString(),
    role: m.role,
  }))
}

export interface TeamMember {
  id: string
  email: string
  displayName: string
  role: 'ADMIN' | 'MEMBER'
}

export async function listTeamMembers(teamId: string): Promise<TeamMember[]> {
  const memberships = await prisma.teamMembership.findMany({
    where: { teamId },
    include: { user: true },
    orderBy: { createdAt: 'asc' },
  })

  return memberships.map((m) => ({
    id: m.user.id,
    email: m.user.email,
    displayName: m.user.displayName,
    role: m.role,
  }))
}

function isUniqueConstraintViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
}

// Scopes the advisory lock used below to "admin-count changes for this
// team" specifically, so it doesn't serialize against unrelated locks
// that might one day use the same per-team hashtext(teamId) key for a
// different purpose.
const ADMIN_GUARD_LOCK_NAMESPACE = 'team-admin-guard'

// Adds an existing user (by email) to a team — there's no invite/signup
// flow, so the target account must already exist. Only a team ADMIN may
// call this (enforced by the route, not here).
//
// Attempts the insert directly rather than checking-then-inserting: a
// check-then-insert has a race window where two simultaneous adds for
// the same person could both pass the "not already a member" check and
// then both try to insert, with the database's own unique constraint
// being the only thing that actually decides which one wins. Catching
// that constraint violation and turning it into a clean 409 (same
// pattern as claimRole's same-role race) avoids a raw 500 on the loser.
export async function addTeamMember(
  teamId: string,
  email: string,
  role: 'ADMIN' | 'MEMBER',
): Promise<TeamMember> {
  const user = await prisma.user.findUnique({ where: { email } })
  if (!user) {
    throw ApiError.notFound('No account found with that email. They need to sign up first.')
  }

  try {
    await prisma.teamMembership.create({ data: { teamId, userId: user.id, role } })
  } catch (err) {
    if (isUniqueConstraintViolation(err)) {
      throw ApiError.conflict('That person is already on this team.')
    }
    throw err
  }

  return { id: user.id, email: user.email, displayName: user.displayName, role }
}

export async function updateMemberRole(
  teamId: string,
  userId: string,
  role: 'ADMIN' | 'MEMBER',
): Promise<TeamMember> {
  return prisma.$transaction(async (tx) => {
    // Serializes this against every other admin-count-affecting change
    // for this team (another concurrent demote, or a remove) — without
    // this, two admins demoting/removing each other at the same moment
    // could each see "2 admins, safe to demote" before either commits,
    // and the team ends up with zero.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ADMIN_GUARD_LOCK_NAMESPACE}), hashtext(${teamId}))`

    const membership = await tx.teamMembership.findUnique({
      where: { teamId_userId: { teamId, userId } },
      include: { user: true },
    })
    if (!membership) {
      throw ApiError.notFound('That person is not on this team.')
    }

    if (role === 'MEMBER' && membership.role === 'ADMIN') {
      const adminCount = await tx.teamMembership.count({ where: { teamId, role: 'ADMIN' } })
      if (adminCount <= 1) {
        throw ApiError.conflict('A team needs at least one admin — promote someone else first.')
      }
    }

    await tx.teamMembership.update({
      where: { teamId_userId: { teamId, userId } },
      data: { role },
    })

    return { id: membership.user.id, email: membership.user.email, displayName: membership.user.displayName, role }
  })
}

export interface RemoveMemberResult {
  // Incidents whose role claims were force-released as part of removing
  // this person — the caller broadcasts a live update for each one
  // (after this transaction commits, same ordering invariant as every
  // other write-then-broadcast path in this codebase).
  affectedIncidentIds: string[]
}

// Removing someone from a team doesn't just delete the membership row —
// it leaves two kinds of now-dangling state if nothing else is done:
// an active commander/responder/observer claim they still "hold" on a
// team incident, and a follow-up that still lists them as owner. Both
// are cleaned up in the same transaction as the removal itself, so a
// removed member is never left looking like they still have a role or
// an open follow-up on a team they're no longer on.
export async function removeMember(
  teamId: string,
  userId: string,
  removedByUserId: string,
): Promise<RemoveMemberResult> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ADMIN_GUARD_LOCK_NAMESPACE}), hashtext(${teamId}))`

    const membership = await tx.teamMembership.findUnique({
      where: { teamId_userId: { teamId, userId } },
    })
    if (!membership) {
      throw ApiError.notFound('That person is not on this team.')
    }

    if (membership.role === 'ADMIN') {
      const adminCount = await tx.teamMembership.count({ where: { teamId, role: 'ADMIN' } })
      if (adminCount <= 1) {
        throw ApiError.conflict('A team needs at least one admin — promote someone else first.')
      }
    }

    const activeClaims = await tx.incidentRoleClaim.findMany({
      where: { userId, releasedAt: null, incident: { teamId } },
    })
    for (const claim of activeClaims) {
      await tx.incidentRoleClaim.update({ where: { id: claim.id }, data: { releasedAt: new Date() } })
      await tx.incidentEvent.create({
        data: {
          incidentId: claim.incidentId,
          type: 'ROLE_RELEASED',
          message: `Released ${claim.role.toLowerCase()} (removed from team)`,
          actorId: removedByUserId,
        },
      })
    }

    await tx.actionItem.updateMany({
      where: { teamId, ownerId: userId },
      data: { ownerId: null },
    })

    await tx.teamMembership.delete({ where: { teamId_userId: { teamId, userId } } })

    return { affectedIncidentIds: activeClaims.map((claim) => claim.incidentId) }
  })
}
