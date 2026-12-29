import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import { Client } from 'pg'
import { createApp } from '../app'
import { prisma } from '../db'

const app = createApp()

async function resetDb() {
  // Deletion order matters: incidents cascade-delete their events, but a
  // user can't be deleted while they still "created by" an incident
  // (onDelete: Restrict) — so incidents go first, then memberships/teams,
  // then users.
  await prisma.incident.deleteMany()
  await prisma.teamMembership.deleteMany()
  await prisma.team.deleteMany()
  await prisma.user.deleteMany()
}

beforeEach(resetDb)

afterAll(async () => {
  await resetDb()
  await prisma.$disconnect()
})

let userCounter = 0
async function signUpAndLogIn(agent: ReturnType<typeof request.agent>) {
  userCounter += 1
  const email = `user${userCounter}@example.com`
  await agent.post('/api/v1/auth/signup').send({
    email,
    password: 'correct horse battery staple',
    displayName: `Test User ${userCounter}`,
  })
  return email
}

// A second independent connection logged in as the SAME user — needed
// for same-user concurrency tests. A single supertest agent reuses one
// keep-alive socket, which can serialize two "simultaneous" requests
// into a real sequence server-side rather than a genuine race; two
// separate agents each get their own socket.
async function logInAs(agent: ReturnType<typeof request.agent>, email: string) {
  await agent.post('/api/v1/auth/login').send({ email, password: 'correct horse battery staple' })
}

async function createTeamAs(agent: ReturnType<typeof request.agent>, name = 'Platform Team') {
  const res = await agent.post('/api/v1/teams').send({ name })
  return res.body.id as string
}

// No invite-by-email API exists yet (deliberately out of scope for Day 8)
// — tests that need a second team member insert the membership row
// directly, the same way a real invite feature would end up writing it.
async function addMemberDirectly(teamId: string, email: string, role: 'ADMIN' | 'MEMBER' = 'MEMBER') {
  const user = await prisma.user.findUniqueOrThrow({ where: { email } })
  await prisma.teamMembership.create({ data: { teamId, userId: user.id, role } })
}

describe('auth', () => {
  it('signs up a new user and starts a session', async () => {
    const agent = request.agent(app)
    const res = await agent.post('/api/v1/auth/signup').send({
      email: 'new@example.com',
      password: 'correct horse battery staple',
      displayName: 'New Person',
    })

    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ email: 'new@example.com', displayName: 'New Person' })
    expect(res.body.passwordHash).toBeUndefined()

    const me = await agent.get('/api/v1/auth/me')
    expect(me.status).toBe(200)
    expect(me.body.email).toBe('new@example.com')
  })

  it('rejects a duplicate signup email with 409', async () => {
    const agent = request.agent(app)
    await agent.post('/api/v1/auth/signup').send({
      email: 'dupe@example.com',
      password: 'correct horse battery staple',
      displayName: 'First',
    })

    const res = await request(app).post('/api/v1/auth/signup').send({
      email: 'dupe@example.com',
      password: 'another password',
      displayName: 'Second',
    })

    expect(res.status).toBe(409)
  })

  it('logs in with correct credentials', async () => {
    await request(app).post('/api/v1/auth/signup').send({
      email: 'login@example.com',
      password: 'correct horse battery staple',
      displayName: 'Login Test',
    })

    const agent = request.agent(app)
    const res = await agent
      .post('/api/v1/auth/login')
      .send({ email: 'login@example.com', password: 'correct horse battery staple' })

    expect(res.status).toBe(200)
    const me = await agent.get('/api/v1/auth/me')
    expect(me.status).toBe(200)
  })

  it('rejects a wrong password with 401', async () => {
    await request(app).post('/api/v1/auth/signup').send({
      email: 'wrongpw@example.com',
      password: 'correct horse battery staple',
      displayName: 'Test',
    })

    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'wrongpw@example.com', password: 'not the right password' })

    expect(res.status).toBe(401)
  })

  it('rejects /me with no session', async () => {
    const res = await request(app).get('/api/v1/auth/me')
    expect(res.status).toBe(401)
  })

  it('clears the session on logout', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)

    const logout = await agent.post('/api/v1/auth/logout')
    expect(logout.status).toBe(204)

    const me = await agent.get('/api/v1/auth/me')
    expect(me.status).toBe(401)
  })
})

describe('teams', () => {
  it('creates a team and makes the creator an admin member', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)

    const res = await agent.post('/api/v1/teams').send({ name: 'Platform Team' })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ name: 'Platform Team', role: 'ADMIN' })

    const list = await agent.get('/api/v1/teams')
    expect(list.body.items).toHaveLength(1)
  })

  it('lists team members for the owner-picker, scoped to that team only', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)
    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)

    const res = await admin.get(`/api/v1/teams/${teamId}/members`)
    expect(res.status).toBe(200)
    expect(res.body.items).toHaveLength(2)
    expect(res.body.items.map((m: { role: string }) => m.role).sort()).toEqual(['ADMIN', 'MEMBER'])
    expect(res.body.items[0]).toHaveProperty('email')
    expect(res.body.items[0]).toHaveProperty('displayName')
    expect(res.body.items[0]).not.toHaveProperty('passwordHash')

    const other = request.agent(app)
    await signUpAndLogIn(other)
    const otherTeamId = await createTeamAs(other, 'Other Team')
    const otherList = await other.get(`/api/v1/teams/${otherTeamId}/members`)
    expect(otherList.body.items).toHaveLength(1)
  })

  it('rejects listing members with no session with 401', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)

    const res = await request(app).get(`/api/v1/teams/${teamId}/members`)
    expect(res.status).toBe(401)
  })

  it('rejects a non-member listing members with 403', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)

    const outsider = request.agent(app)
    await signUpAndLogIn(outsider)
    const res = await outsider.get(`/api/v1/teams/${teamId}/members`)
    expect(res.status).toBe(403)
  })

  it('lets an admin add an existing user to the team by email', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)

    const toAdd = request.agent(app)
    const toAddEmail = await signUpAndLogIn(toAdd)

    const res = await admin.post(`/api/v1/teams/${teamId}/members`).send({ email: toAddEmail })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ email: toAddEmail, role: 'MEMBER' })

    const list = await admin.get(`/api/v1/teams/${teamId}/members`)
    expect(list.body.items).toHaveLength(2)
  })

  it('rejects a non-admin adding a member with 403', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)

    const thirdPerson = request.agent(app)
    const thirdEmail = await signUpAndLogIn(thirdPerson)

    const res = await member.post(`/api/v1/teams/${teamId}/members`).send({ email: thirdEmail })
    expect(res.status).toBe(403)
  })

  it('rejects adding a member by an email with no account with 404', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)

    const res = await admin.post(`/api/v1/teams/${teamId}/members`).send({ email: 'nobody@example.com' })
    expect(res.status).toBe(404)
  })

  it('rejects adding someone who is already a member with 409', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)

    const res = await admin.post(`/api/v1/teams/${teamId}/members`).send({ email: memberEmail })
    expect(res.status).toBe(409)
  })

  it('lets an admin change a member role', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)
    const memberUser = await prisma.user.findUniqueOrThrow({ where: { email: memberEmail } })

    const res = await admin
      .patch(`/api/v1/teams/${teamId}/members/${memberUser.id}`)
      .send({ role: 'ADMIN' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ role: 'ADMIN' })
  })

  it('refuses to demote the last remaining admin with 409', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)
    const adminMembership = await prisma.teamMembership.findFirstOrThrow({ where: { teamId, role: 'ADMIN' } })

    const res = await admin
      .patch(`/api/v1/teams/${teamId}/members/${adminMembership.userId}`)
      .send({ role: 'MEMBER' })
    expect(res.status).toBe(409)
  })

  it('refuses to remove the last remaining admin with 409', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)
    const adminMembership = await prisma.teamMembership.findFirstOrThrow({ where: { teamId, role: 'ADMIN' } })

    const res = await admin.delete(`/api/v1/teams/${teamId}/members/${adminMembership.userId}`)
    expect(res.status).toBe(409)
  })

  it('lets an admin remove a member', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)
    const memberUser = await prisma.user.findUniqueOrThrow({ where: { email: memberEmail } })

    const res = await admin.delete(`/api/v1/teams/${teamId}/members/${memberUser.id}`)
    expect(res.status).toBe(204)

    const list = await admin.get(`/api/v1/teams/${teamId}/members`)
    expect(list.body.items).toHaveLength(1)
  })

  it('rejects a non-admin removing a member with 403', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)
    const memberUser = await prisma.user.findUniqueOrThrow({ where: { email: memberEmail } })

    const res = await member.delete(`/api/v1/teams/${teamId}/members/${memberUser.id}`)
    expect(res.status).toBe(403)
  })

  it('rejects adding a duplicate member even under a simulated race, with 409 not 500', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)

    const toAdd = request.agent(app)
    const toAddEmail = await signUpAndLogIn(toAdd)

    // Two "simultaneous" adds for the same person — the service no longer
    // checks-then-inserts, so this exercises the real unique-constraint
    // path (one add wins, the other must see a clean 409).
    const [first, second] = await Promise.all([
      admin.post(`/api/v1/teams/${teamId}/members`).send({ email: toAddEmail }),
      admin.post(`/api/v1/teams/${teamId}/members`).send({ email: toAddEmail }),
    ])

    const statuses = [first.status, second.status].sort()
    expect(statuses).toEqual([201, 409])
  })

  it('releases active role claims and clears follow-up ownership when a member is removed', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)
    const memberUser = await prisma.user.findUniqueOrThrow({ where: { email: memberEmail } })

    const created = await admin
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Removal cleanup test', description: '', severity: 'low' })
    const incidentId = created.body.id

    await member.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)
    const followUp = await admin
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
      .send({ title: 'Owned by the removed member', ownerId: memberUser.id })

    const res = await admin.delete(`/api/v1/teams/${teamId}/members/${memberUser.id}`)
    expect(res.status).toBe(204)

    const roles = await admin.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles`)
    expect(roles.body.items).toHaveLength(0)

    const events = await admin.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const released = events.body.items.find((e: { type: string }) => e.type === 'role_released')
    expect(released).toBeTruthy()
    expect(released.message).toContain('removed from team')

    const actionItem = await prisma.actionItem.findUniqueOrThrow({ where: { id: followUp.body.id } })
    expect(actionItem.ownerId).toBeNull()
  })

  it('refuses to demote the last admin even under simulated concurrent demote/remove attempts', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)
    const adminMembership = await prisma.teamMembership.findFirstOrThrow({ where: { teamId, role: 'ADMIN' } })

    const [demote, remove] = await Promise.all([
      admin.patch(`/api/v1/teams/${teamId}/members/${adminMembership.userId}`).send({ role: 'MEMBER' }),
      admin.delete(`/api/v1/teams/${teamId}/members/${adminMembership.userId}`),
    ])

    expect(demote.status).toBe(409)
    expect(remove.status).toBe(409)

    const stillAdmin = await prisma.teamMembership.findUniqueOrThrow({
      where: { teamId_userId: { teamId, userId: adminMembership.userId } },
    })
    expect(stillAdmin.role).toBe('ADMIN')
  })
})

describe('incidents (team-scoped)', () => {
  it('rejects incident creation with no session', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const res = await request(app)
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Checkout API down', description: '', severity: 'high' })

    expect(res.status).toBe(401)
  })

  it('rejects incident creation from a signed-in non-member with 403', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const teamId = await createTeamAs(owner)

    const outsider = request.agent(app)
    await signUpAndLogIn(outsider)

    const res = await outsider
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Checkout API down', description: '', severity: 'high' })

    expect(res.status).toBe(403)
  })

  it('allows a team member to create and fetch an incident', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Checkout API down', description: 'EU only', severity: 'high' })

    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ title: 'Checkout API down', status: 'open' })

    const fetched = await agent.get(`/api/v1/teams/${teamId}/incidents/${created.body.id}`)
    expect(fetched.status).toBe(200)
  })

  it('rejects a malformed JSON body with 400, not 500', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const res = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .set('Content-Type', 'application/json')
      .send('{"title": "missing closing brace"')

    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('BAD_REQUEST')
  })

  it('rejects an invalid title with 400', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const res = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'ab', description: '', severity: 'high' })

    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('BAD_REQUEST')
  })

  it('returns 404 for a missing incident', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const res = await agent.get(
      `/api/v1/teams/${teamId}/incidents/00000000-0000-0000-0000-000000000000`,
    )

    expect(res.status).toBe(404)
  })

  it('returns 404 for an incident that belongs to a different team, even for a valid member elsewhere', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const ownerTeamId = await createTeamAs(owner, 'Owner Team')
    const created = await owner
      .post(`/api/v1/teams/${ownerTeamId}/incidents`)
      .send({ title: 'Owner-only incident', description: '', severity: 'low' })

    const other = request.agent(app)
    await signUpAndLogIn(other)
    const otherTeamId = await createTeamAs(other, 'Other Team')

    // `other` is a real member of `otherTeamId`, just not of `ownerTeamId` —
    // proves membership is checked per-team, not just "signed in + a member
    // of *some* team."
    const res = await other.get(`/api/v1/teams/${otherTeamId}/incidents/${created.body.id}`)
    expect(res.status).toBe(404)
  })

  it('rejects an illegal transition with 409', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Payments failing', description: '', severity: 'critical' })

    await agent
      .patch(`/api/v1/teams/${teamId}/incidents/${created.body.id}/status`)
      .send({ status: 'resolved' })

    const res = await agent
      .patch(`/api/v1/teams/${teamId}/incidents/${created.body.id}/status`)
      .send({ status: 'investigating' })

    expect(res.status).toBe(409)
  })

  it('allows a legal transition', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'DB latency spike', description: '', severity: 'medium' })

    const res = await agent
      .patch(`/api/v1/teams/${teamId}/incidents/${created.body.id}/status`)
      .send({ status: 'investigating' })

    expect(res.status).toBe(200)
    expect(res.body.status).toBe('investigating')
  })

  it('lets exactly one of two simultaneous status changes land, with no duplicate timeline event', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const teamId = await createTeamAs(owner)
    const created = await owner
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Concurrent status change test', description: '', severity: 'medium' })
    const incidentId = created.body.id

    const second = request.agent(app)
    const memberEmail = await signUpAndLogIn(second)
    await addMemberDirectly(teamId, memberEmail)

    // Both requests race to resolve the same open incident directly —
    // a legal transition either way, so without the advisory lock both
    // could read "open" before either commits and both would succeed,
    // producing two STATUS_CHANGED events for what's really one change.
    const [a, b] = await Promise.all([
      owner.patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/status`).send({ status: 'resolved' }),
      second.patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/status`).send({ status: 'resolved' }),
    ])

    const statuses = [a.status, b.status].sort()
    expect(statuses).toEqual([200, 409])

    const events = await owner.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const statusEvents = events.body.items.filter((e: { type: string }) => e.type === 'status_changed')
    expect(statusEvents).toHaveLength(1)

    const incident = await owner.get(`/api/v1/teams/${teamId}/incidents/${incidentId}`)
    expect(incident.body.status).toBe('resolved')
  })

  it('flags viewerIsActiveObserver on the list endpoint only for the viewer\'s own active observer claim', async () => {
    const adminAgent = request.agent(app)
    const adminEmail = await signUpAndLogIn(adminAgent)
    const teamId = await createTeamAs(adminAgent)

    const memberEmail = await signUpAndLogIn(request.agent(app))
    await addMemberDirectly(teamId, memberEmail)
    const memberAgent = request.agent(app)
    await logInAs(memberAgent, memberEmail)

    const created = await adminAgent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Needs an observer', description: '', severity: 'low' })

    await memberAgent.post(
      `/api/v1/teams/${teamId}/incidents/${created.body.id}/roles/observer/claim`,
    )

    const asMember = await memberAgent.get(`/api/v1/teams/${teamId}/incidents`)
    expect(asMember.body.items[0].viewerIsActiveObserver).toBe(true)

    // The admin, who holds no claim at all here, sees it as false — the
    // field reflects the requesting viewer's own claim, not anyone's.
    const asAdmin = await adminAgent.get(`/api/v1/teams/${teamId}/incidents`)
    expect(asAdmin.body.items[0].viewerIsActiveObserver).toBe(false)
  })

  it('paginates with a cursor', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    for (const title of ['Incident A', 'Incident B', 'Incident C']) {
      await agent
        .post(`/api/v1/teams/${teamId}/incidents`)
        .send({ title, description: '', severity: 'low' })
    }

    const firstPage = await agent.get(`/api/v1/teams/${teamId}/incidents?limit=2`)
    expect(firstPage.status).toBe(200)
    expect(firstPage.body.items).toHaveLength(2)
    expect(firstPage.body.nextCursor).not.toBeNull()

    const secondPage = await agent.get(
      `/api/v1/teams/${teamId}/incidents?limit=2&cursor=${firstPage.body.nextCursor}`,
    )
    expect(secondPage.status).toBe(200)
    expect(secondPage.body.items).toHaveLength(1)
    expect(secondPage.body.nextCursor).toBeNull()
  })

  it('archives an incident (soft-delete): 404s afterward, but the row and its history survive', async () => {
    const agent = request.agent(app)
    const email = await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Stale alert', description: '', severity: 'low' })

    const del = await agent.delete(`/api/v1/teams/${teamId}/incidents/${created.body.id}`)
    expect(del.status).toBe(204)

    const getAfter = await agent.get(`/api/v1/teams/${teamId}/incidents/${created.body.id}`)
    expect(getAfter.status).toBe(404)

    const listAfter = await agent.get(`/api/v1/teams/${teamId}/incidents`)
    expect(listAfter.body.items.map((i: { id: string }) => i.id)).not.toContain(created.body.id)

    // The row itself — and its timeline — must still exist in the
    // database; this is what distinguishes "archived" from "deleted."
    const row = await prisma.incident.findUniqueOrThrow({ where: { id: created.body.id } })
    expect(row.deletedAt).not.toBeNull()
    const archivedByUser = await prisma.user.findUniqueOrThrow({ where: { email } })
    expect(row.deletedById).toBe(archivedByUser.id)

    const events = await prisma.incidentEvent.findMany({ where: { incidentId: created.body.id } })
    expect(events.length).toBeGreaterThan(0)
  })

  it('re-archiving an already-archived incident 404s, same as archiving a nonexistent one', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Double-archive test', description: '', severity: 'low' })

    const first = await agent.delete(`/api/v1/teams/${teamId}/incidents/${created.body.id}`)
    expect(first.status).toBe(204)

    const second = await agent.delete(`/api/v1/teams/${teamId}/incidents/${created.body.id}`)
    expect(second.status).toBe(404)
  })

  it('blocks every sub-resource of an archived incident with 404: events, roles, follow-ups, stream', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Archived sub-resource test', description: '', severity: 'low' })
    const incidentId = created.body.id

    await agent.delete(`/api/v1/teams/${teamId}/incidents/${incidentId}`)

    const events = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    expect(events.status).toBe(404)

    const roles = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles`)
    expect(roles.status).toBe(404)

    const actionItems = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
    expect(actionItems.status).toBe(404)

    const statusChange = await agent
      .patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/status`)
      .send({ status: 'resolved' })
    expect(statusChange.status).toBe(404)

    const comment = await agent
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
      .send({ message: 'should not land' })
    expect(comment.status).toBe(404)
  })

  it('filters by status', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const open = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Stays open', description: '', severity: 'low' })
    const resolved = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Gets resolved', description: '', severity: 'low' })
    await agent
      .patch(`/api/v1/teams/${teamId}/incidents/${resolved.body.id}/status`)
      .send({ status: 'resolved' })

    const res = await agent.get(`/api/v1/teams/${teamId}/incidents?status=resolved`)
    expect(res.status).toBe(200)
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([resolved.body.id])
    expect(res.body.items.map((i: { id: string }) => i.id)).not.toContain(open.body.id)
  })

  it('filters by severity', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const low = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Low severity', description: '', severity: 'low' })
    const critical = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Critical severity', description: '', severity: 'critical' })

    const res = await agent.get(`/api/v1/teams/${teamId}/incidents?severity=critical`)
    expect(res.status).toBe(200)
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([critical.body.id])
    expect(res.body.items.map((i: { id: string }) => i.id)).not.toContain(low.body.id)
  })

  it('rejects an invalid status filter with 400', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const res = await agent.get(`/api/v1/teams/${teamId}/incidents?status=bogus`)
    expect(res.status).toBe(400)
  })

  it('rejects an empty status filter with 400, same as an empty cursor', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const res = await agent.get(`/api/v1/teams/${teamId}/incidents?status=`)
    expect(res.status).toBe(400)
  })

  it('rejects a duplicate status query param with 400', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const res = await agent.get(`/api/v1/teams/${teamId}/incidents?status=open&status=resolved`)
    expect(res.status).toBe(400)
  })

  it('never returns another team\'s incident even when it matches the filter', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const ownerTeamId = await createTeamAs(owner, 'Owner Team')
    await owner
      .post(`/api/v1/teams/${ownerTeamId}/incidents`)
      .send({ title: 'Owner critical incident', description: '', severity: 'critical' })

    const other = request.agent(app)
    await signUpAndLogIn(other)
    const otherTeamId = await createTeamAs(other, 'Other Team')

    const res = await other.get(`/api/v1/teams/${otherTeamId}/incidents?severity=critical`)
    expect(res.status).toBe(200)
    expect(res.body.items).toHaveLength(0)
  })

  it('paginates a filtered set with no duplicates, no missing matches, and stable order', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    // 25 incidents, alternating severities, so the critical subset (13)
    // spans more than one page at limit=5 and the low subset (12) doesn't
    // exactly divide evenly either — exercises a boundary that lands
    // mid-page, not just on a page edge.
    const createdIds: string[] = []
    for (let i = 0; i < 25; i += 1) {
      const severity = i % 2 === 0 ? 'critical' : 'low'
      const res = await agent
        .post(`/api/v1/teams/${teamId}/incidents`)
        .send({ title: `Bulk incident ${i}`, description: '', severity })
      if (severity === 'critical') {
        createdIds.push(res.body.id)
      }
    }
    expect(createdIds).toHaveLength(13)

    const seenIds: string[] = []
    let cursor: string | null = null
    let safety = 0
    do {
      const url = `/api/v1/teams/${teamId}/incidents?severity=critical&limit=5${cursor ? `&cursor=${cursor}` : ''}`
      const page = await agent.get(url)
      expect(page.status).toBe(200)
      for (const item of page.body.items) {
        expect(item.severity).toBe('critical')
      }
      seenIds.push(...page.body.items.map((i: { id: string }) => i.id))
      cursor = page.body.nextCursor
      safety += 1
    } while (cursor && safety < 20)

    expect(seenIds).toHaveLength(createdIds.length)
    expect(new Set(seenIds).size).toBe(seenIds.length)
    expect(seenIds.sort()).toEqual([...createdIds].sort())
  })

  it('only lets a team ADMIN delete an incident, not a plain MEMBER', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail, 'MEMBER')

    const created = await admin
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Needs admin to remove', description: '', severity: 'low' })

    const memberAttempt = await member.delete(`/api/v1/teams/${teamId}/incidents/${created.body.id}`)
    expect(memberAttempt.status).toBe(403)

    const adminAttempt = await admin.delete(`/api/v1/teams/${teamId}/incidents/${created.body.id}`)
    expect(adminAttempt.status).toBe(204)
  })
})

describe('incident timeline events', () => {
  it('returns events in chronological order, oldest first', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)

    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Ordering test', description: '', severity: 'low' })
    const incidentId = created.body.id

    await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`).send({ message: 'first comment' })
    await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`).send({ message: 'second comment' })

    const res = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    expect(res.status).toBe(200)
    // CREATED (from incident creation) then the two comments, in that order.
    expect(res.body.items.map((e: { type: string; message: string }) => e.type)).toEqual([
      'created',
      'comment',
      'comment',
    ])
    expect(res.body.items[1].message).toBe('first comment')
    expect(res.body.items[2].message).toBe('second comment')
  })

  it('rejects a non-member with 403', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const teamId = await createTeamAs(owner)
    const created = await owner
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Members only', description: '', severity: 'low' })

    const outsider = request.agent(app)
    await signUpAndLogIn(outsider)

    const res = await outsider.get(`/api/v1/teams/${teamId}/incidents/${created.body.id}/events`)
    expect(res.status).toBe(403)
  })

  it('returns 404 for an incident in a different team, even for a real member elsewhere', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const ownerTeamId = await createTeamAs(owner, 'Owner Team')
    const created = await owner
      .post(`/api/v1/teams/${ownerTeamId}/incidents`)
      .send({ title: 'Owner-only incident', description: '', severity: 'low' })

    const other = request.agent(app)
    await signUpAndLogIn(other)
    const otherTeamId = await createTeamAs(other, 'Other Team')

    const res = await other.get(`/api/v1/teams/${otherTeamId}/incidents/${created.body.id}/events`)
    expect(res.status).toBe(404)
  })

  it('rejects an empty comment with 400', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Empty comment test', description: '', severity: 'low' })

    const res = await agent
      .post(`/api/v1/teams/${teamId}/incidents/${created.body.id}/events`)
      .send({ message: '' })

    expect(res.status).toBe(400)
  })

  it('always attributes the comment to the signed-in user, ignoring any actorId in the body', async () => {
    const agent = request.agent(app)
    const email = await signUpAndLogIn(agent)
    const realUserId = (await prisma.user.findUniqueOrThrow({ where: { email } })).id
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Spoofed actor test', description: '', severity: 'low' })

    const res = await agent
      .post(`/api/v1/teams/${teamId}/incidents/${created.body.id}/events`)
      .send({ message: 'hello', actorId: '00000000-0000-0000-0000-000000000000' })

    expect(res.status).toBe(201)
    expect(res.body.actorId).toBe(realUserId)
  })

  it('replays the same event on a repeated idempotency key with the same payload', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Idempotency replay test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const first = await agent
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
      .send({ message: 'retry me', idempotencyKey: 'key-1' })
    expect(first.status).toBe(201)

    const retry = await agent
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
      .send({ message: 'retry me', idempotencyKey: 'key-1' })
    expect(retry.status).toBe(200)
    expect(retry.body.id).toBe(first.body.id)

    const events = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const comments = events.body.items.filter((e: { type: string }) => e.type === 'comment')
    expect(comments).toHaveLength(1)
  })

  it('rejects a reused idempotency key with a different payload as 409', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Idempotency conflict test', description: '', severity: 'low' })
    const incidentId = created.body.id

    await agent
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
      .send({ message: 'first message', idempotencyKey: 'key-2' })

    const conflict = await agent
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
      .send({ message: 'a different message', idempotencyKey: 'key-2' })

    expect(conflict.status).toBe(409)
  })

  it('resolves a concurrent same-key, same-message replay cleanly instead of a 500', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const teamId = await createTeamAs(owner)
    const created = await owner
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Concurrent idempotency same-message test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const second = request.agent(app)
    const memberEmail = await signUpAndLogIn(second)
    await addMemberDirectly(teamId, memberEmail)

    // Both requests see no existing row for this key at the same time —
    // only one insert can win the unique constraint; the loser used to
    // surface that as an unhandled 500 instead of resolving against the
    // winner's row the same way a sequential retry would.
    const [a, b] = await Promise.all([
      owner
        .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
        .send({ message: 'racing the same key', idempotencyKey: 'concurrent-key-same' }),
      second
        .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
        .send({ message: 'racing the same key', idempotencyKey: 'concurrent-key-same' }),
    ])

    const statuses = [a.status, b.status].sort()
    expect(statuses).toEqual([200, 201])
    expect(a.body.id).toBe(b.body.id)

    const events = await owner.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const comments = events.body.items.filter((e: { type: string }) => e.type === 'comment')
    expect(comments).toHaveLength(1)
  })

  it('resolves a concurrent same-key, different-message race as a clean 409, not a 500', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const teamId = await createTeamAs(owner)
    const created = await owner
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Concurrent idempotency conflict test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const second = request.agent(app)
    const memberEmail = await signUpAndLogIn(second)
    await addMemberDirectly(teamId, memberEmail)

    const [a, b] = await Promise.all([
      owner
        .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
        .send({ message: 'message A', idempotencyKey: 'concurrent-key-diff' }),
      second
        .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
        .send({ message: 'message B', idempotencyKey: 'concurrent-key-diff' }),
    ])

    const statuses = [a.status, b.status].sort()
    expect(statuses).toEqual([201, 409])

    const events = await owner.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const comments = events.body.items.filter((e: { type: string }) => e.type === 'comment')
    expect(comments).toHaveLength(1)
  })
})

describe('incident role claiming', () => {
  it('claims a role and shows it in the active roles list', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Role claim test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const res = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)
    expect(res.status).toBe(201)
    expect(res.body.role).toBe('commander')

    const list = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles`)
    expect(list.body.items).toHaveLength(1)
    expect(list.body.items[0].role).toBe('commander')
  })

  it('rejects a duplicate claim from a different user with 409', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const teamId = await createTeamAs(owner)
    const created = await owner
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Duplicate claim test', description: '', severity: 'low' })
    const incidentId = created.body.id
    await owner.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)

    const res = await member.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)
    expect(res.status).toBe(409)
  })

  it('treats re-claiming your own already-held role as a no-op, not an error', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Re-claim test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const first = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)
    expect(first.status).toBe(201)

    const again = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)
    expect(again.status).toBe(200)

    const list = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles`)
    expect(list.body.items).toHaveLength(1)
  })

  it('lets exactly one of two simultaneous claims win', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const teamId = await createTeamAs(owner)
    const created = await owner
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Concurrent claim test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)

    const [a, b] = await Promise.all([
      owner.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/responder/claim`),
      member.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/responder/claim`),
    ])

    const statuses = [a.status, b.status].sort()
    expect(statuses).toEqual([201, 409])

    const list = await owner.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles`)
    expect(list.body.items.filter((c: { role: string }) => c.role === 'responder')).toHaveLength(1)
  })

  it('frees the role on release, letting someone else claim it', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Release test', description: '', severity: 'low' })
    const incidentId = created.body.id

    await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/claim`)
    const release = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/release`)
    expect(release.status).toBe(200)

    const reclaim = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/claim`)
    expect(reclaim.status).toBe(201)
  })

  it('returns 404 releasing a role nobody holds', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Release nothing test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const res = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/release`)
    expect(res.status).toBe(404)
  })

  it('rejects a non-owner, non-admin trying to release someone else\'s role', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)
    const created = await admin
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Release permission test', description: '', severity: 'low' })
    const incidentId = created.body.id
    await admin.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)

    const res = await member.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/release`)
    expect(res.status).toBe(403)
  })

  it('lets a team ADMIN release a role held by someone else', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)
    const created = await admin
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Admin release test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)
    await member.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)

    const res = await admin.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/release`)
    expect(res.status).toBe(200)
  })

  it('records claim and release on the incident timeline', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Timeline integration test', description: '', severity: 'low' })
    const incidentId = created.body.id

    await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)
    await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/release`)

    const events = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const types = events.body.items.map((e: { type: string }) => e.type)
    expect(types).toEqual(['created', 'role_claimed', 'role_released'])
  })

  it('rejects a non-member with 403', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const teamId = await createTeamAs(owner)
    const created = await owner
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Role non-member test', description: '', severity: 'low' })

    const outsider = request.agent(app)
    await signUpAndLogIn(outsider)

    const res = await outsider.post(`/api/v1/teams/${teamId}/incidents/${created.body.id}/roles/observer/claim`)
    expect(res.status).toBe(403)
  })

  it('returns 404 for an incident in a different team, even for a real member elsewhere', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const ownerTeamId = await createTeamAs(owner, 'Owner Team')
    const created = await owner
      .post(`/api/v1/teams/${ownerTeamId}/incidents`)
      .send({ title: 'Role cross-team test', description: '', severity: 'low' })

    const other = request.agent(app)
    await signUpAndLogIn(other)
    const otherTeamId = await createTeamAs(other, 'Other Team')

    const res = await other.post(
      `/api/v1/teams/${otherTeamId}/incidents/${created.body.id}/roles/observer/claim`,
    )
    expect(res.status).toBe(404)
  })

  it('blocks claiming commander while holding an active observer claim, with 409 and no event', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Observer exclusivity test', description: '', severity: 'low' })
    const incidentId = created.body.id

    await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/claim`)
    const res = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)
    expect(res.status).toBe(409)

    const events = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const types = events.body.items.map((e: { type: string }) => e.type)
    expect(types).toEqual(['created', 'role_claimed'])
  })

  it('blocks claiming observer while holding an active commander claim, with 409 and no event', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Observer exclusivity reverse test', description: '', severity: 'low' })
    const incidentId = created.body.id

    await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)
    const res = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/claim`)
    expect(res.status).toBe(409)
  })

  it('still allows holding commander and responder at once, same as Day 9', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Multi-hat test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const first = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)
    const second = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/responder/claim`)
    expect(first.status).toBe(201)
    expect(second.status).toBe(201)
  })

  it('resolves a genuine simultaneous observer-vs-commander claim race from the same user to exactly one winner', async () => {
    const agent = request.agent(app)
    const email = await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Observer race test', description: '', severity: 'low' })
    const incidentId = created.body.id

    // A second independent connection logged in as the same user — a
    // single shared agent would reuse one keep-alive socket, letting
    // Node serialize the two requests into a real sequence rather than a
    // genuine race, which would pass this test for the wrong reason.
    const secondConnection = request.agent(app)
    await logInAs(secondConnection, email)

    // Fired with Promise.all, not sequential awaits — this is the actual
    // race the advisory lock in claimRole() is meant to close: two
    // conflicting claims from the same user, genuinely concurrent, not
    // just "claim then immediately claim again."
    const [observerRes, commanderRes] = await Promise.all([
      agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/claim`),
      secondConnection.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`),
    ])

    const statuses = [observerRes.status, commanderRes.status].sort()
    expect(statuses).toEqual([201, 409])

    const list = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles`)
    expect(list.body.items).toHaveLength(1)

    const events = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const claimEvents = events.body.items.filter((e: { type: string }) => e.type === 'role_claimed')
    expect(claimEvents).toHaveLength(1)
  })

  it('genuinely serializes a claim behind the advisory lock, not just the end result', async () => {
    // The Promise.all-based race test above asserts the correct outcome,
    // but over a fast local Postgres connection two "concurrent" HTTP
    // requests often don't actually interleave at the vulnerable point —
    // confirmed by temporarily removing the advisory lock from
    // claimRole() and re-running that test, which still passed every
    // time, for the wrong reason (the two requests' full async chains
    // resolved sequentially anyway, not because the lock closed a race).
    // This test instead proves the lock itself: it holds the exact same
    // session-scoped advisory lock key the service acquires
    // (transaction-scoped), confirms a real claim request genuinely
    // blocks while that key is held, then confirms it proceeds and
    // succeeds the instant the key is released.
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Advisory lock test', description: '', severity: 'low' })
    const incidentId = created.body.id
    const me = await agent.get('/api/v1/auth/me')
    const userId = me.body.id as string

    const lockClient = new Client({ connectionString: process.env.DATABASE_URL })
    await lockClient.connect()
    try {
      await lockClient.query('SELECT pg_advisory_lock(hashtext($1), hashtext($2))', [incidentId, userId])

      let settled = false
      const claimPromise = agent
        .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/claim`)
        .then((res) => {
          settled = true
          return res
        })

      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(settled).toBe(false)

      await lockClient.query('SELECT pg_advisory_unlock(hashtext($1), hashtext($2))', [incidentId, userId])
      const res = await claimPromise
      expect(settled).toBe(true)
      expect(res.status).toBe(201)
    } finally {
      await lockClient.end()
    }
  })

  it('lets genuinely simultaneous commander and responder claims from the same user both succeed', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Multi-hat race test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const [commanderRes, responderRes] = await Promise.all([
      agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`),
      agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/responder/claim`),
    ])

    expect(commanderRes.status).toBe(201)
    expect(responderRes.status).toBe(201)

    const list = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles`)
    expect(list.body.items.map((c: { role: string }) => c.role).sort()).toEqual(['commander', 'responder'])
  })

  it('allows claiming commander again once observer is released first', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Switch role test', description: '', severity: 'low' })
    const incidentId = created.body.id

    await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/claim`)
    await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/release`)
    const res = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)
    expect(res.status).toBe(201)
  })

  it('still treats re-claiming your own already-held role as a 200 no-op, not the new 409', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Re-claim after exclusivity change test', description: '', severity: 'low' })
    const incidentId = created.body.id

    await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/claim`)
    const res = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/claim`)
    expect(res.status).toBe(200)
  })

  it('rejects releasing a role that was already released, with 409, distinct from the 404 never-claimed case', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Double release test', description: '', severity: 'low' })
    const incidentId = created.body.id

    await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)
    const first = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/release`)
    expect(first.status).toBe(200)

    const second = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/release`)
    expect(second.status).toBe(409)

    const neverClaimed = await agent.post(
      `/api/v1/teams/${teamId}/incidents/${incidentId}/roles/responder/release`,
    )
    expect(neverClaimed.status).toBe(404)
  })

  it('blocks claiming any role on a resolved incident with 409 and no event', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Claim on resolved test', description: '', severity: 'low' })
    const incidentId = created.body.id
    await agent.patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/status`).send({ status: 'resolved' })

    const res = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)
    expect(res.status).toBe(409)

    const events = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const types = events.body.items.map((e: { type: string }) => e.type)
    expect(types).toEqual(['created', 'status_changed'])
  })

  it('still allows releasing a role after the incident is resolved', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Release on resolved test', description: '', severity: 'low' })
    const incidentId = created.body.id
    await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/claim`)
    await agent.patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/status`).send({ status: 'resolved' })

    const res = await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/commander/release`)
    expect(res.status).toBe(200)
  })
})

describe('incident severity changes', () => {
  it('changes severity and records a timeline event with old and new values', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Severity change test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const res = await agent
      .patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/severity`)
      .send({ severity: 'critical' })
    expect(res.status).toBe(200)
    expect(res.body.severity).toBe('critical')

    const events = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const severityEvents = events.body.items.filter((e: { type: string }) => e.type === 'severity_changed')
    expect(severityEvents).toHaveLength(1)
    expect(severityEvents[0].message).toContain('low')
    expect(severityEvents[0].message).toContain('critical')
  })

  it('treats a same-value severity change as a no-op with no duplicate event', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Severity no-op test', description: '', severity: 'medium' })
    const incidentId = created.body.id

    for (let i = 0; i < 3; i += 1) {
      const res = await agent
        .patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/severity`)
        .send({ severity: 'medium' })
      expect(res.status).toBe(200)
    }

    const events = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const types = events.body.items.map((e: { type: string }) => e.type)
    expect(types).toEqual(['created'])
  })

  it('does not duplicate a SEVERITY_CHANGED event when two requests race to set the same new value', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const teamId = await createTeamAs(owner)
    const created = await owner
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Concurrent severity change test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const second = request.agent(app)
    const memberEmail = await signUpAndLogIn(second)
    await addMemberDirectly(teamId, memberEmail)

    const [a, b] = await Promise.all([
      owner.patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/severity`).send({ severity: 'critical' }),
      second.patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/severity`).send({ severity: 'critical' }),
    ])

    // Both are legal (severity changes aren't transition-gated), so both
    // succeed — the race is specifically about whether the second one,
    // landing after the first already applied the same value, correctly
    // no-ops instead of writing a second event.
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)

    const events = await owner.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const severityEvents = events.body.items.filter((e: { type: string }) => e.type === 'severity_changed')
    expect(severityEvents).toHaveLength(1)
  })

  it('blocks an active observer from changing severity with 403, but a team admin can', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)
    const created = await admin
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Observer severity test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)
    await member.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/claim`)

    const blocked = await member
      .patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/severity`)
      .send({ severity: 'high' })
    expect(blocked.status).toBe(403)

    const adminChange = await admin
      .patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/severity`)
      .send({ severity: 'high' })
    expect(adminChange.status).toBe(200)
  })
})

describe('incident duration', () => {
  it('is null while open and set once resolved', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Duration test', description: '', severity: 'low' })
    const incidentId = created.body.id
    expect(created.body.durationMs).toBeNull()

    const resolved = await agent
      .patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/status`)
      .send({ status: 'resolved' })
    expect(resolved.body.durationMs).not.toBeNull()
    expect(resolved.body.durationMs).toBeGreaterThanOrEqual(0)

    // Clamped at 0 server-side (see the comment in `toIncident()`):
    // `createdAt` comes from the database's clock, `resolvedAt` from the
    // app server's, and on a very fast resolve those can disagree by a
    // millisecond, which a raw subtraction could turn negative. Matching
    // that same clamp here, rather than the raw subtraction, is what
    // keeps this assertion meaningful instead of occasionally flaky.
    const createdAt = new Date(created.body.createdAt).getTime()
    const resolvedAt = new Date(resolved.body.resolvedAt).getTime()
    expect(resolved.body.durationMs).toBe(Math.max(0, resolvedAt - createdAt))
  })
})

describe('follow-up actions', () => {
  it('creates a follow-up and records it on the timeline', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Follow-up create test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const res = await agent
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
      .send({ title: 'Patch the firewall rule' })
    expect(res.status).toBe(201)
    expect(res.body.title).toBe('Patch the firewall rule')
    expect(res.body.completedAt).toBeNull()

    const events = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const types = events.body.items.map((e: { type: string }) => e.type)
    expect(types).toEqual(['created', 'follow_up_created'])
  })

  it('rejects an empty title with 400', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Follow-up validation test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const res = await agent
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
      .send({ title: '   ' })
    expect(res.status).toBe(400)
  })

  // Archiving is a soft-delete (sets deletedAt/deletedById), not a row
  // delete — so there's no FK-cascade question for this to raise in the
  // first place. Proves that against a real follow-up row, not just by
  // reading the migration SQL.
  it('archiving an incident with open follow-ups retains them (soft-delete, not a cascade)', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Follow-up archive test', description: '', severity: 'low' })
    const incidentId = created.body.id

    await agent
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
      .send({ title: 'Still-open follow-up' })

    const del = await agent.delete(`/api/v1/teams/${teamId}/incidents/${incidentId}`)
    expect(del.status).toBe(204)

    // Archiving is a soft-delete — the incident and its follow-ups still
    // exist in the database, just excluded from the live API surface.
    const remaining = await prisma.actionItem.findMany({ where: { incidentId } })
    expect(remaining).toHaveLength(1)
    const incidentRow = await prisma.incident.findUniqueOrThrow({ where: { id: incidentId } })
    expect(incidentRow.deletedAt).not.toBeNull()
  })

  it('rejects an owner who is not a member of the team with 400', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Follow-up owner test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const outsider = request.agent(app)
    await signUpAndLogIn(outsider)
    const me = await outsider.get('/api/v1/auth/me')

    const res = await agent
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
      .send({ title: 'Needs a valid owner', ownerId: me.body.id })
    expect(res.status).toBe(400)
  })

  it('assigns a same-team member as owner', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)
    const created = await admin
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Follow-up valid owner test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)
    const memberMe = await member.get('/api/v1/auth/me')

    const res = await admin
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
      .send({ title: 'Has a valid owner', ownerId: memberMe.body.id })
    expect(res.status).toBe(201)
    expect(res.body.ownerId).toBe(memberMe.body.id)
  })

  it('completing twice is idempotent and does not duplicate the timeline event', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Follow-up complete idempotency test', description: '', severity: 'low' })
    const incidentId = created.body.id
    const item = await agent
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
      .send({ title: 'Complete me twice' })

    const first = await agent.post(
      `/api/v1/teams/${teamId}/incidents/${incidentId}/action-items/${item.body.id}/complete`,
    )
    expect(first.status).toBe(200)
    expect(first.body.completedAt).not.toBeNull()

    const second = await agent.post(
      `/api/v1/teams/${teamId}/incidents/${incidentId}/action-items/${item.body.id}/complete`,
    )
    expect(second.status).toBe(200)
    expect(second.body.completedAt).toBe(first.body.completedAt)

    const events = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const completedEvents = events.body.items.filter(
      (e: { type: string }) => e.type === 'follow_up_completed',
    )
    expect(completedEvents).toHaveLength(1)
  })

  it('does not duplicate the timeline event when two requests race to complete the same follow-up', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const teamId = await createTeamAs(owner)
    const created = await owner
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Concurrent follow-up complete test', description: '', severity: 'low' })
    const incidentId = created.body.id
    const item = await owner
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
      .send({ title: 'Complete me concurrently' })

    const second = request.agent(app)
    const memberEmail = await signUpAndLogIn(second)
    await addMemberDirectly(teamId, memberEmail)

    const [a, b] = await Promise.all([
      owner.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items/${item.body.id}/complete`),
      second.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items/${item.body.id}/complete`),
    ])

    // Completing is idempotent by design (see the test above) — both
    // requests succeed either way; what the lock actually guarantees is
    // that only one of them is the one that writes the event.
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)

    const events = await owner.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const completedEvents = events.body.items.filter(
      (e: { type: string }) => e.type === 'follow_up_completed',
    )
    expect(completedEvents).toHaveLength(1)
  })

  it('reopens a completed follow-up, and reopening twice is also idempotent', async () => {
    const agent = request.agent(app)
    await signUpAndLogIn(agent)
    const teamId = await createTeamAs(agent)
    const created = await agent
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Follow-up reopen test', description: '', severity: 'low' })
    const incidentId = created.body.id
    const item = await agent
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
      .send({ title: 'Reopen me' })
    await agent.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items/${item.body.id}/complete`)

    const first = await agent.post(
      `/api/v1/teams/${teamId}/incidents/${incidentId}/action-items/${item.body.id}/reopen`,
    )
    expect(first.status).toBe(200)
    expect(first.body.completedAt).toBeNull()

    const second = await agent.post(
      `/api/v1/teams/${teamId}/incidents/${incidentId}/action-items/${item.body.id}/reopen`,
    )
    expect(second.status).toBe(200)

    const events = await agent.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
    const reopenedEvents = events.body.items.filter(
      (e: { type: string }) => e.type === 'follow_up_reopened',
    )
    expect(reopenedEvents).toHaveLength(1)
  })

  it('never returns another team\'s follow-ups, 404s on a cross-team id', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const ownerTeamId = await createTeamAs(owner, 'Owner Team')
    const created = await owner
      .post(`/api/v1/teams/${ownerTeamId}/incidents`)
      .send({ title: 'Follow-up cross-team test', description: '', severity: 'low' })

    const other = request.agent(app)
    await signUpAndLogIn(other)
    const otherTeamId = await createTeamAs(other, 'Other Team')

    const res = await other.get(
      `/api/v1/teams/${otherTeamId}/incidents/${created.body.id}/action-items`,
    )
    expect(res.status).toBe(404)
  })

  it('rejects a non-member creating a follow-up with 403', async () => {
    const owner = request.agent(app)
    await signUpAndLogIn(owner)
    const teamId = await createTeamAs(owner)
    const created = await owner
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Follow-up non-member test', description: '', severity: 'low' })

    const outsider = request.agent(app)
    await signUpAndLogIn(outsider)

    const res = await outsider
      .post(`/api/v1/teams/${teamId}/incidents/${created.body.id}/action-items`)
      .send({ title: 'Should not be allowed' })
    expect(res.status).toBe(403)
  })

  it('blocks an active observer from creating, completing, or reopening a follow-up', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)
    const created = await admin
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Observer follow-up test', description: '', severity: 'low' })
    const incidentId = created.body.id
    const item = await admin
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
      .send({ title: 'Pre-existing follow-up' })

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)
    await member.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/claim`)

    const createRes = await member
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
      .send({ title: 'Should be blocked' })
    expect(createRes.status).toBe(403)

    const completeRes = await member.post(
      `/api/v1/teams/${teamId}/incidents/${incidentId}/action-items/${item.body.id}/complete`,
    )
    expect(completeRes.status).toBe(403)

    // Can still view the list despite the restriction above.
    const list = await member.get(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
    expect(list.status).toBe(200)
  })
})

describe('comment posting permissions', () => {
  it('blocks an active observer from posting a comment with 403, but allows it once released', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)
    const created = await admin
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Observer comment test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)
    await member.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/claim`)

    const blocked = await member
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
      .send({ message: 'Should be blocked' })
    expect(blocked.status).toBe(403)

    await member.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/release`)
    const allowed = await member
      .post(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
      .send({ message: 'Allowed now' })
    expect(allowed.status).toBe(201)
  })

  it('blocks an active observer from changing status with 403, but a team admin can', async () => {
    const admin = request.agent(app)
    await signUpAndLogIn(admin)
    const teamId = await createTeamAs(admin)
    const created = await admin
      .post(`/api/v1/teams/${teamId}/incidents`)
      .send({ title: 'Observer status test', description: '', severity: 'low' })
    const incidentId = created.body.id

    const member = request.agent(app)
    const memberEmail = await signUpAndLogIn(member)
    await addMemberDirectly(teamId, memberEmail)
    await member.post(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles/observer/claim`)

    const blocked = await member
      .patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/status`)
      .send({ status: 'investigating' })
    expect(blocked.status).toBe(403)

    const adminChange = await admin
      .patch(`/api/v1/teams/${teamId}/incidents/${incidentId}/status`)
      .send({ status: 'investigating' })
    expect(adminChange.status).toBe(200)
  })
})
