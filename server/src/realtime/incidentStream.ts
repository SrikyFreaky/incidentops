import type { Response } from 'express'
import { prisma } from '../db'

// Every running instance listens on this channel via the dedicated
// connection in pgListener.ts — see that file for why a plain Prisma
// query can publish but can't subscribe.
export const INCIDENT_UPDATES_CHANNEL = 'incident_updates'

// Per-instance only: who's connected to *this* process via SSE right
// now. Cross-instance delivery is handled by Postgres NOTIFY (see
// broadcastIncidentUpdate/pgListener.ts), not by this map.
const subscribers = new Map<string, Set<Response>>()

export function subscribe(incidentId: string, res: Response): void {
  let set = subscribers.get(incidentId)
  if (!set) {
    set = new Set()
    subscribers.set(incidentId, set)
  }
  set.add(res)
}

export function unsubscribe(incidentId: string, res: Response): void {
  const set = subscribers.get(incidentId)
  if (!set) return
  set.delete(res)
  if (set.size === 0) subscribers.delete(incidentId)
}

// Deliberately a lightweight "something changed" signal, not the actual
// event payload. The client reacts by refetching the real data through
// the normal GET endpoints — meaning the database stays the single
// source of truth (per the plan's own wording), and a duplicate or
// out-of-order signal is harmless: it just causes one extra refetch of
// current state, never a wrong state.
// Test-only visibility into the registry — there's no other way to
// observe "did disconnect actually clean this up" from outside the
// module, short of reaching into its closed-over state.
export function __getSubscriberCountForTests(incidentId: string): number {
  return subscribers.get(incidentId)?.size ?? 0
}

// Called only from pgListener.ts's notification handler — writes to
// whatever subscribers happen to be connected to *this* instance.
export function deliverLocally(incidentId: string): void {
  const set = subscribers.get(incidentId)
  if (!set) return

  for (const res of set) {
    res.write(`data: ${JSON.stringify({ incidentId })}\n\n`)
  }
}

// Called by business logic after a state change. Publishes via Postgres
// NOTIFY rather than writing directly to local subscribers — every
// instance running the dedicated LISTEN connection (including this one)
// receives it and delivers to whichever clients are connected to it.
// This is what makes the signal reach subscribers connected to a
// *different* instance than the one that handled the write; the old
// in-memory-only version couldn't.
// Fire-and-forget by design (callers don't await it): a lost NOTIFY just
// costs subscribers one missed live-refresh signal, never wrong data —
// so a transient publish failure is logged and swallowed rather than
// surfaced as a 500 on an otherwise-successful request.
// Every caller follows the same shape: `await someService(...)` for the
// actual write, then this, as two separate statements — never inside
// the write's own `$transaction` callback. That ordering is what
// guarantees this only ever runs after the write has actually
// committed: if the preceding `await` throws (including a transaction
// that rolled back), control never reaches this call at all. See
// stream.test.ts's idempotency-conflict test for this proven against a
// real rejected write, not just reasoned about.
export async function broadcastIncidentUpdate(incidentId: string): Promise<void> {
  try {
    await prisma.$executeRaw`SELECT pg_notify(${INCIDENT_UPDATES_CHANNEL}, ${incidentId})`
  } catch (err) {
    // Message only, same reasoning as pgListener.ts's describeError —
    // never the raw error object.
    console.error(
      'failed to publish incident update notification:',
      err instanceof Error ? err.message : 'unknown error',
    )
  }
}
