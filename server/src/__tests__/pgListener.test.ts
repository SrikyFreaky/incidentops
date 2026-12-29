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
  return { write: vi.fn() } as unknown as Response
}

describe('incident listener reconnection', () => {
  it('reconnects after its backend connection is killed and resumes delivering notifications exactly once', async () => {
    const firstPid = await __getListenerBackendPidForTests()
    expect(firstPid).toBeDefined()

    const incidentId = 'reconnect-test-incident'
    const res = fakeSubscriber()
    subscribe(incidentId, res)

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
    }
  }, 15000)
})
