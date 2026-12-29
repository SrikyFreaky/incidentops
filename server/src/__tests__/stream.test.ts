import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Server } from 'node:http'
import { createApp } from '../app'
import { prisma } from '../db'
import { __getSubscriberCountForTests } from '../realtime/incidentStream'
import { startIncidentListener, stopIncidentListener } from '../realtime/pgListener'

// Supertest buffers the whole response body, which doesn't work for a
// long-lived SSE stream — these tests run the app on a real listening
// socket and read it with plain `fetch`/`AbortController` instead.
let server: Server
let baseUrl: string

beforeAll(async () => {
  // Must be connected before any test posts a comment — a NOTIFY sent
  // before this LISTEN is established is simply lost, same as it would
  // be for a real second instance that hadn't finished starting up yet.
  await startIncidentListener()

  const app = createApp()
  server = app.listen(0)
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  baseUrl = `http://127.0.0.1:${port}`
})

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()))
  })
  await stopIncidentListener()
  await prisma.$disconnect()
})

async function resetDb() {
  await prisma.incident.deleteMany()
  await prisma.teamMembership.deleteMany()
  await prisma.team.deleteMany()
  await prisma.user.deleteMany()
}

beforeEach(resetDb)

let userCounter = 0

async function signUpAndGetCookie(): Promise<string> {
  userCounter += 1
  const email = `stream-user${userCounter}@example.com`
  const res = await fetch(`${baseUrl}/api/v1/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password: 'correct horse battery staple',
      displayName: `Stream User ${userCounter}`,
    }),
  })
  const cookies = res.headers.getSetCookie
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie') ?? '']
  const cookie = cookies[0]?.split(';')[0]
  if (!cookie) throw new Error('no set-cookie header on signup response')
  return cookie
}

async function signUpAndGetCookieWithEmail(): Promise<{ cookie: string; email: string }> {
  userCounter += 1
  const email = `stream-user${userCounter}@example.com`
  const res = await fetch(`${baseUrl}/api/v1/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password: 'correct horse battery staple',
      displayName: `Stream User ${userCounter}`,
    }),
  })
  const cookies = res.headers.getSetCookie
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie') ?? '']
  const cookie = cookies[0]?.split(';')[0]
  if (!cookie) throw new Error('no set-cookie header on signup response')
  return { cookie, email }
}

async function createTeam(cookie: string, name = 'Stream Team'): Promise<string> {
  const res = await fetch(`${baseUrl}/api/v1/teams`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name }),
  })
  const body = await res.json()
  return body.id
}

async function createIncident(
  cookie: string,
  teamId: string,
  title = 'Stream test incident',
): Promise<string> {
  const res = await fetch(`${baseUrl}/api/v1/teams/${teamId}/incidents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ title, description: '', severity: 'low' }),
  })
  const body = await res.json()
  return body.id
}

function addMember(cookie: string, teamId: string, email: string, role: 'ADMIN' | 'MEMBER' = 'MEMBER') {
  return fetch(`${baseUrl}/api/v1/teams/${teamId}/members`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ email, role }),
  })
}

function removeMember(cookie: string, teamId: string, userId: string) {
  return fetch(`${baseUrl}/api/v1/teams/${teamId}/members/${userId}`, {
    method: 'DELETE',
    headers: { Cookie: cookie },
  })
}

function logout(cookie: string) {
  return fetch(`${baseUrl}/api/v1/auth/logout`, { method: 'POST', headers: { Cookie: cookie } })
}

async function currentUserId(cookie: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { Cookie: cookie } })
  const body = await res.json()
  return body.id as string
}

function postComment(
  cookie: string,
  teamId: string,
  incidentId: string,
  message: string,
  idempotencyKey?: string,
) {
  return fetch(`${baseUrl}/api/v1/teams/${teamId}/incidents/${incidentId}/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ message, idempotencyKey }),
  })
}

// A thin wrapper holding one reader for the lifetime of a single test —
// `read()` can be called repeatedly (each call waits for *new* content
// matching its own predicate), and `close()` releases the connection
// once at the end, instead of each call tearing the stream down.
function openStreamReader(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader()
  const decoder = new TextDecoder()

  async function read(predicate: (buffer: string) => boolean, timeoutMs: number): Promise<string> {
    let buffer = ''
    const deadline = Date.now() + timeoutMs

    while (Date.now() < deadline) {
      const remaining = deadline - Date.now()
      const result = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) =>
          setTimeout(() => resolve({ done: true, value: undefined }), remaining),
        ),
      ])
      if (result.done) break
      buffer += decoder.decode(result.value, { stream: true })
      if (predicate(buffer)) break
    }

    return buffer
  }

  async function close() {
    await reader.cancel().catch(() => {})
  }

  // Keeps reading until the stream actually ends (server called
  // `res.end()`) or the timeout elapses — distinct from `read()` above,
  // which stops as soon as its predicate matches new content and treats
  // a timeout the same as a real end-of-stream.
  async function waitForClose(timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now()
      const result = await Promise.race([
        reader.read().then((r) => ({ real: true, ...r })),
        new Promise<{ real: false; done: false; value: undefined }>((resolve) =>
          setTimeout(() => resolve({ real: false, done: false, value: undefined }), remaining),
        ),
      ])
      if (result.real && result.done) return true
    }
    return false
  }

  return { read, close, waitForClose }
}

describe('incident SSE stream', () => {
  it('rejects a request with no session with 401', async () => {
    const owner = await signUpAndGetCookie()
    const teamId = await createTeam(owner)
    const incidentId = await createIncident(owner, teamId)

    const res = await fetch(`${baseUrl}/api/v1/teams/${teamId}/incidents/${incidentId}/stream`)
    expect(res.status).toBe(401)
  })

  it('rejects a signed-in non-member with 403', async () => {
    const owner = await signUpAndGetCookie()
    const teamId = await createTeam(owner)
    const incidentId = await createIncident(owner, teamId)

    const outsider = await signUpAndGetCookie()
    const res = await fetch(`${baseUrl}/api/v1/teams/${teamId}/incidents/${incidentId}/stream`, {
      headers: { Cookie: outsider },
    })
    expect(res.status).toBe(403)
  })

  it('returns 404 for an incident in a different team', async () => {
    const owner = await signUpAndGetCookie()
    const ownerTeamId = await createTeam(owner, 'Owner Team')
    const incidentId = await createIncident(owner, ownerTeamId)

    const other = await signUpAndGetCookie()
    const otherTeamId = await createTeam(other, 'Other Team')

    const res = await fetch(`${baseUrl}/api/v1/teams/${otherTeamId}/incidents/${incidentId}/stream`, {
      headers: { Cookie: other },
    })
    expect(res.status).toBe(404)
  })

  it('signals a subscriber when a comment is posted', async () => {
    const owner = await signUpAndGetCookie()
    const teamId = await createTeam(owner)
    const incidentId = await createIncident(owner, teamId)

    const streamRes = await fetch(`${baseUrl}/api/v1/teams/${teamId}/incidents/${incidentId}/stream`, {
      headers: { Cookie: owner },
    })
    expect(streamRes.status).toBe(200)
    expect(streamRes.headers.get('content-type')).toContain('text/event-stream')

    const stream = openStreamReader(streamRes.body!)
    try {
      const initial = await stream.read((buf) => buf.includes('connected'), 3000)
      expect(initial).toContain(': connected')

      await postComment(owner, teamId, incidentId, 'triggering a signal')

      const afterComment = await stream.read(
        (buf) => buf.includes(`"incidentId":"${incidentId}"`),
        3000,
      )
      expect(afterComment).toContain(`data: {"incidentId":"${incidentId}"}`)
    } finally {
      await stream.close()
    }
  })

  it("never signals a subscriber about a different incident's change", async () => {
    const owner = await signUpAndGetCookie()
    const teamId = await createTeam(owner)
    const watchedIncidentId = await createIncident(owner, teamId, 'Watched incident')
    const otherIncidentId = await createIncident(owner, teamId, 'Unrelated incident')

    const streamRes = await fetch(
      `${baseUrl}/api/v1/teams/${teamId}/incidents/${watchedIncidentId}/stream`,
      { headers: { Cookie: owner } },
    )
    const stream = openStreamReader(streamRes.body!)
    try {
      await stream.read((buf) => buf.includes('connected'), 3000)

      await postComment(owner, teamId, otherIncidentId, 'should not be visible to the other stream')

      const after = await stream.read((buf) => buf.includes('data:'), 1500)
      expect(after).not.toContain('data:')
    } finally {
      await stream.close()
    }
  })

  it('does not signal subscribers when a write fails and nothing was actually committed', async () => {
    const owner = await signUpAndGetCookie()
    const teamId = await createTeam(owner)
    const incidentId = await createIncident(owner, teamId)
    const key = 'conflict-key'

    // Establish a real idempotency key first — not wrapped in the signal
    // assertion below, since this one is expected to succeed and signal.
    await postComment(owner, teamId, incidentId, 'original message', key)

    const streamRes = await fetch(`${baseUrl}/api/v1/teams/${teamId}/incidents/${incidentId}/stream`, {
      headers: { Cookie: owner },
    })
    const stream = openStreamReader(streamRes.body!)
    try {
      await stream.read((buf) => buf.includes('connected'), 3000)

      // Same idempotency key, different message — the service rejects
      // this with 409 and creates nothing. If broadcastIncidentUpdate
      // could ever fire for a write that didn't actually commit, it
      // would show up here as a spurious signal.
      const conflictRes = await postComment(owner, teamId, incidentId, 'a different message', key)
      expect(conflictRes.status).toBe(409)

      const after = await stream.read((buf) => buf.includes('data:'), 1500)
      expect(after).not.toContain('data:')
    } finally {
      await stream.close()
    }
  })

  it('cleans up the subscriber registry when the client disconnects', async () => {
    const owner = await signUpAndGetCookie()
    const teamId = await createTeam(owner)
    const incidentId = await createIncident(owner, teamId)

    const controller = new AbortController()
    const streamRes = await fetch(`${baseUrl}/api/v1/teams/${teamId}/incidents/${incidentId}/stream`, {
      headers: { Cookie: owner },
      signal: controller.signal,
    })
    const stream = openStreamReader(streamRes.body!)
    await stream.read((buf) => buf.includes('connected'), 3000)

    expect(__getSubscriberCountForTests(incidentId)).toBe(1)

    controller.abort()

    // `req.on('close')` fires asynchronously after the abort — poll
    // briefly rather than assuming it's instantaneous.
    const deadline = Date.now() + 2000
    while (__getSubscriberCountForTests(incidentId) > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }

    expect(__getSubscriberCountForTests(incidentId)).toBe(0)
  })

  it('closes an open stream for a member removed from the team, within the revalidation bound', async () => {
    const owner = await signUpAndGetCookie()
    const teamId = await createTeam(owner)
    const incidentId = await createIncident(owner, teamId)

    const { cookie: member, email: memberEmail } = await signUpAndGetCookieWithEmail()
    await addMember(owner, teamId, memberEmail)
    const memberUserId = await currentUserId(member)

    const streamRes = await fetch(`${baseUrl}/api/v1/teams/${teamId}/incidents/${incidentId}/stream`, {
      headers: { Cookie: member },
    })
    const stream = openStreamReader(streamRes.body!)
    await stream.read((buf) => buf.includes('connected'), 3000)
    expect(__getSubscriberCountForTests(incidentId)).toBe(1)

    const removeRes = await removeMember(owner, teamId, memberUserId)
    expect(removeRes.status).toBe(204)

    const closed = await stream.waitForClose(5000)
    expect(closed).toBe(true)
  })

  it('closes an open stream after the subscribing user logs out, within the revalidation bound', async () => {
    const owner = await signUpAndGetCookie()
    const teamId = await createTeam(owner)
    const incidentId = await createIncident(owner, teamId)

    const streamRes = await fetch(`${baseUrl}/api/v1/teams/${teamId}/incidents/${incidentId}/stream`, {
      headers: { Cookie: owner },
    })
    const stream = openStreamReader(streamRes.body!)
    await stream.read((buf) => buf.includes('connected'), 3000)

    const logoutRes = await logout(owner)
    expect(logoutRes.status).toBe(204)

    const closed = await stream.waitForClose(5000)
    expect(closed).toBe(true)
  })

  it('keeps a normal two-window connection open and delivering for a still-valid member', async () => {
    const owner = await signUpAndGetCookie()
    const teamId = await createTeam(owner)
    const incidentId = await createIncident(owner, teamId)

    const { cookie: member, email: memberEmail } = await signUpAndGetCookieWithEmail()
    await addMember(owner, teamId, memberEmail)

    const streamRes = await fetch(`${baseUrl}/api/v1/teams/${teamId}/incidents/${incidentId}/stream`, {
      headers: { Cookie: member },
    })
    const stream = openStreamReader(streamRes.body!)
    try {
      await stream.read((buf) => buf.includes('connected'), 3000)

      // Give at least one revalidation pass a chance to run (test config
      // uses a short interval) — the connection should survive it, since
      // nothing about this member's standing has changed.
      await new Promise((resolve) => setTimeout(resolve, 500))

      await postComment(owner, teamId, incidentId, 'still live after revalidation')
      const after = await stream.read((buf) => buf.includes(`"incidentId":"${incidentId}"`), 3000)
      expect(after).toContain(`data: {"incidentId":"${incidentId}"}`)
    } finally {
      await stream.close()
    }
  })
})
