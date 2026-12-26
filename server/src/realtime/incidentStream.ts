import type { Response } from 'express'

// In-process only — correct as long as this runs as a single instance
// (confirmed: Render's free Web Service runs WEB_CONCURRENCY=1). Scaling
// to multiple instances would need a real pub/sub (e.g. Redis) so a
// broadcast from one instance reaches subscribers connected to another.
// Flagged, not built — out of scope while there's only one instance.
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

export function broadcastIncidentUpdate(incidentId: string): void {
  const set = subscribers.get(incidentId)
  if (!set) return

  for (const res of set) {
    res.write(`data: ${JSON.stringify({ incidentId })}\n\n`)
  }
}
