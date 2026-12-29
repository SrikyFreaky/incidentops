import type { Request, Response } from 'express'
import { prisma } from '../db'

// Every running instance listens on this channel via the dedicated
// connection in pgListener.ts — see that file for why a plain Prisma
// query can publish but can't subscribe.
export const INCIDENT_UPDATES_CHANNEL = 'incident_updates'

// Captured once at connect time, then used to periodically re-check that
// this specific connection is still allowed to keep receiving events —
// see revalidation below. `sessionStore`/`sessionId` (not `req.session`
// itself) are what let that check see a logout or removal that happened
// *after* this connection opened: `req.session` is a snapshot from the
// moment the request was handled and never updates on its own.
export interface SubscriberContext {
  incidentId: string
  userId: string
  teamId: string
  sessionId: string
  sessionStore: Request['sessionStore']
}

interface Subscriber {
  res: Response
  context: SubscriberContext
}

// Per-instance only: who's connected to *this* process via SSE right
// now. Cross-instance delivery is handled by Postgres NOTIFY (see
// broadcastIncidentUpdate/pgListener.ts), not by this map.
const subscribers = new Map<string, Set<Subscriber>>()

export function subscribe(incidentId: string, res: Response, context: SubscriberContext): void {
  let set = subscribers.get(incidentId)
  if (!set) {
    set = new Set()
    subscribers.set(incidentId, set)
  }
  set.add({ res, context })
}

export function unsubscribe(incidentId: string, res: Response): void {
  const set = subscribers.get(incidentId)
  if (!set) return
  for (const sub of set) {
    if (sub.res === res) set.delete(sub)
  }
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

function closeDeadSubscriber(incidentId: string, sub: Subscriber): void {
  unsubscribe(incidentId, sub.res)
  try {
    sub.res.end()
  } catch {
    // Already closed — nothing to clean up beyond the registry entry
    // above.
  }
}

// Called only from pgListener.ts's notification handler — writes to
// whatever subscribers happen to be connected to *this* instance.
export function deliverLocally(incidentId: string): void {
  const set = subscribers.get(incidentId)
  if (!set) return

  for (const sub of set) {
    try {
      sub.res.write(`data: ${JSON.stringify({ incidentId })}\n\n`)
    } catch {
      // A write to an already-broken connection (e.g. the client vanished
      // between the last heartbeat and this write, before `close` fired)
      // shouldn't take the rest of this instance's subscribers down with
      // it — drop just this one.
      closeDeadSubscriber(incidentId, sub)
    }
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

// A still-open SSE connection doesn't automatically learn about a logout
// or a team-membership removal that happens after it was established —
// `req.session` is a snapshot from connect time, and the connection
// itself is never told "the thing you were watching is now off-limits."
// This re-derives both facts from scratch on every pass: is the session
// this connection was opened with still the one logged in (catches
// logout and expiry), and is that user still a member of the incident's
// team (catches removal)? Either failing closes the connection.
//
// Bounded, not instant: see REVALIDATION_INTERVAL_MS. A faster bound
// would mean more DB load per idle connection; this project's choice is
// a 30-second worst case, documented in the README alongside the other
// security tradeoffs.
async function isSubscriberStillValid(context: SubscriberContext): Promise<boolean> {
  const stored = await new Promise<(Record<string, unknown> & { userId?: string }) | null | undefined>(
    (resolve, reject) => {
      context.sessionStore.get(context.sessionId, (err, session) =>
        err ? reject(err) : resolve(session as (Record<string, unknown> & { userId?: string }) | null | undefined),
      )
    },
  )

  if (!stored || stored.userId !== context.userId) return false

  const membership = await prisma.teamMembership.findUnique({
    where: { teamId_userId: { teamId: context.teamId, userId: context.userId } },
  })
  if (!membership) return false

  const incident = await prisma.incident.findFirst({
    where: { id: context.incidentId, teamId: context.teamId },
    select: { id: true },
  })
  return incident !== null
}

export const REVALIDATION_INTERVAL_MS = Math.min(
  Number(process.env.SSE_REVALIDATION_INTERVAL_MS ?? 30_000),
  30_000,
)

// Test-only counter, incremented once per pass regardless of how many
// subscribers existed — lets a test prove the automatic timer actually
// fired (and later, actually stopped firing after
// stopIncidentStreamRevalidation()) without depending on a real
// subscriber or guessing at timing.
let revalidationPassCountForTests = 0

async function runRevalidationPass(): Promise<void> {
  revalidationPassCountForTests += 1
  for (const [incidentId, set] of subscribers) {
    for (const sub of set) {
      const stillValid = await isSubscriberStillValid(sub.context).catch(() => false)
      if (!stillValid) closeDeadSubscriber(incidentId, sub)
    }
  }
}

export function __getRevalidationPassCountForTests(): number {
  return revalidationPassCountForTests
}

// Started once, at module load, rather than lazily per-subscriber — one
// timer for the whole process regardless of how many connections are
// open. `unref()` so this alone never keeps the process (or a test
// runner) alive.
const revalidationTimer = setInterval(() => {
  runRevalidationPass().catch((err) => {
    console.error(
      'SSE revalidation pass failed:',
      err instanceof Error ? err.message : 'unknown error',
    )
  })
}, REVALIDATION_INTERVAL_MS)
revalidationTimer.unref()

// `unref()` above already stops this timer from keeping the process
// alive on its own, but a graceful shutdown (index.ts's SIGTERM/SIGINT
// handler, alongside stopIncidentListener()) should still stop it
// explicitly rather than leaving it firing in the background for
// whatever remains of the process's life.
export function stopIncidentStreamRevalidation(): void {
  clearInterval(revalidationTimer)
}

// Test-only: forces an out-of-schedule revalidation pass instead of
// waiting out the real interval.
export function __runRevalidationPassForTests(): Promise<void> {
  return runRevalidationPass()
}
