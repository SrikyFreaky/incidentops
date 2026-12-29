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

// Adds an existing user (by email) to a team — there's no invite/signup
// flow, so the target account must already exist. Only a team ADMIN may
// call this (enforced by the route, not here).
export async function addTeamMember(
  teamId: string,
  email: string,
  role: 'ADMIN' | 'MEMBER',
): Promise<TeamMember> {
  const user = await prisma.user.findUnique({ where: { email } })
  if (!user) {
    throw ApiError.notFound('No account found with that email. They need to sign up first.')
  }

  const existing = await prisma.teamMembership.findUnique({
    where: { teamId_userId: { teamId, userId: user.id } },
  })
  if (existing) {
    throw ApiError.conflict('That person is already on this team.')
  }

  await prisma.teamMembership.create({ data: { teamId, userId: user.id, role } })
  return { id: user.id, email: user.email, displayName: user.displayName, role }
}

async function assertNotLastAdmin(teamId: string, userId: string) {
  const adminCount = await prisma.teamMembership.count({ where: { teamId, role: 'ADMIN' } })
  const membership = await prisma.teamMembership.findUnique({
    where: { teamId_userId: { teamId, userId } },
  })
  if (membership?.role === 'ADMIN' && adminCount <= 1) {
    throw ApiError.conflict('A team needs at least one admin — promote someone else first.')
  }
}

export async function updateMemberRole(
  teamId: string,
  userId: string,
  role: 'ADMIN' | 'MEMBER',
): Promise<TeamMember> {
  const membership = await prisma.teamMembership.findUnique({
    where: { teamId_userId: { teamId, userId } },
    include: { user: true },
  })
  if (!membership) {
    throw ApiError.notFound('That person is not on this team.')
  }

  if (role === 'MEMBER') {
    await assertNotLastAdmin(teamId, userId)
  }

  await prisma.teamMembership.update({
    where: { teamId_userId: { teamId, userId } },
    data: { role },
  })

  return { id: membership.user.id, email: membership.user.email, displayName: membership.user.displayName, role }
}

export async function removeMember(teamId: string, userId: string): Promise<void> {
  const membership = await prisma.teamMembership.findUnique({
    where: { teamId_userId: { teamId, userId } },
  })
  if (!membership) {
    throw ApiError.notFound('That person is not on this team.')
  }

  await assertNotLastAdmin(teamId, userId)

  await prisma.teamMembership.delete({ where: { teamId_userId: { teamId, userId } } })
}
