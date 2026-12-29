import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Response } from 'express'
import { Client } from 'pg'
import { prisma } from '../db'
import { broadcastIncidentUpdate, subscribe, unsubscribe } from '../realtime/incidentStream'
import {
  __getListenerBackendPidForTests,
  startIncidentListener,
  stopIncidentListener,
} from '../realtime/pgListener'

// A second, independent connection used only to forcibly kill the
// listener's own backend from the outside — simulating exactly the kind
// of drop (network blip, pooler recycling the connection) that the
// listener has to recover from on its own in production.
let admin: Client

beforeAll(async () => {
  admin = new Client({ connectionString: process.env.DATABASE_URL })
  await admin.connect()
  await startIncidentListener()
})

afterAll(async () => {
  await stopIncidentListener()
  await admin.end()
  await prisma.$disconnect()
})

function fakeSubscriber() {
  return { write: vi.fn(), end: vi.fn() } as unknown as Response
}

// A minimal but real-shaped revocation context — the SSE revalidation
// pass (incidentStream.ts) now runs for every subscriber regardless of
// which test registered it, and checks a real session store + real
// team/incident rows. Without this, that pass would see an incomplete
// context, treat the subscriber as invalid, and evict it mid-test —
// unrelated to what this test is actually exercising.
function fakeSessionStore(userId: string) {
  return {
    get: (_sid: string, callback: (err: unknown, session?: { userId: string } | null) => void) => {
      callback(null, { userId })
    },
  } as unknown as import('express').Request['sessionStore']
}

describe('incident listener reconnection', () => {
  it('reconnects after its backend connection is killed and resumes delivering notifications exactly once', async () => {
    const firstPid = await __getListenerBackendPidForTests()
    expect(firstPid).toBeDefined()

    const suffix = Date.now()
    const user = await prisma.user.create({
      data: { email: `pg-listener-${suffix}@example.com`, passwordHash: 'not-a-real-hash', displayName: 'PG Listener Tester' },
    })
    const team = await prisma.team.create({ data: { name: 'PG Listener Team' } })
    await prisma.teamMembership.create({ data: { teamId: team.id, userId: user.id, role: 'ADMIN' } })
    const incident = await prisma.incident.create({
      data: { teamId: team.id, createdById: user.id, title: 'Reconnect test incident', severity: 'LOW' },
    })
    const incidentId = incident.id

    const res = fakeSubscriber()
    subscribe(incidentId, res, {
      incidentId,
      userId: user.id,
      teamId: team.id,
      sessionId: 'fake-session-id',
      sessionStore: fakeSessionStore(user.id),
    })

    try {
      // Simulate a dropped connection the listener didn't choose to
      // close itself — the same situation a network blip or a pooler
      // recycling the connection would cause in production.
      await admin.query('SELECT pg_terminate_backend($1)', [firstPid])

      // Reconnect is on a fixed delay (RECONNECT_DELAY_MS, 2s) — poll
      // rather than assume the exact timing.
      const deadline = Date.now() + 8000
      let secondPid: number | undefined
      while (Date.now() < deadline) {
        secondPid = await __getListenerBackendPidForTests().catch(() => undefined)
        if (secondPid && secondPid !== firstPid) break
        await new Promise((resolve) => setTimeout(resolve, 200))
      }

      expect(secondPid).toBeDefined()
      expect(secondPid).not.toBe(firstPid)

      // Prove it actually works again, not just that a connection
      // exists — publish a real update and confirm local delivery.
      await broadcastIncidentUpdate(incidentId)

      const deliveredBy = Date.now() + 3000
      while ((res.write as ReturnType<typeof vi.fn>).mock.calls.length === 0 && Date.now() < deliveredBy) {
        await new Promise((resolve) => setTimeout(resolve, 50))
      }

      expect(res.write).toHaveBeenCalledTimes(1)
      expect(res.write).toHaveBeenCalledWith(`data: ${JSON.stringify({ incidentId })}\n\n`)
    } finally {
      unsubscribe(incidentId, res)
      await prisma.incident.deleteMany({ where: { id: incidentId } })
      await prisma.teamMembership.deleteMany({ where: { teamId: team.id } })
      await prisma.team.deleteMany({ where: { id: team.id } })
      await prisma.user.deleteMany({ where: { id: user.id } })
    }
  }, 15000)
})
