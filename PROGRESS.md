# Progress Log

Daily log of what got built. Updated as I go.

## Day 1
- [x] Project scaffolding (Vite + React + TypeScript)
- [x] Basic incident form (controlled inputs)
- [x] Incident list view

## Day 2
- [x] Reducer-based state for incident status transitions
- [x] Custom hook for incident state
- [x] Loading / error / empty states

## Day 3
- [x] React Hook Form + Zod validation
- [x] TanStack Query wired up
- [x] Optimistic create with rollback on failure

## Day 4
- [x] Node.js API skeleton
- [x] Request validation + consistent error responses
- [x] Pagination on list endpoint

## Day 5
- [x] PostgreSQL schema (users, teams, incidents, events)
- [x] Foreign keys + constraints
- [x] First transaction

## Day 6
- [x] Session auth
- [x] Team membership + role checks enforced server-side

## Day 7
- [x] End-to-end: sign in, create incident, see it persisted
- [x] Seed data + smoke test
- [x] First deploy

## Day 8
- [x] Append-only timeline events (read + post comment)
- [x] Idempotency key on comment posting (replay vs. conflict)
- [x] requireRole('ADMIN') — only an admin can delete an incident
- [x] Incident detail view with timeline + comment form
- [x] Tests: ordering, cross-team 404, non-member 403, empty comment 400,
      actor-from-session, idempotency replay/conflict, admin-only delete

## Day 9
- [x] Per-incident role claiming (commander/responder/observer)
- [x] Claim/release recorded on the timeline
- [x] Duplicate claim rejected; simultaneous claims — exactly one wins

## Day 10
- [x] Stream new events to connected clients (SSE, per-incident)
- [x] Live update in two browser windows — verified, not just assumed

## Day 11
- [x] Handle reconnects (verified: offline -> online catches up on missed changes)
- [x] Duplicate/out-of-order delivery handled by construction (refetch-on-signal, not payload trust)
- [x] Database stays the source of truth throughout

## Day 12
- [x] Server-side status/severity filtering, cursor pagination with load-more
- [x] Loading/error state gaps audited and fixed; role release gated by permission
- [x] Form input preserved across a failed mutation instead of being cleared
- [x] Focus managed on navigation between the list and detail views
- [x] Playwright e2e coverage for filters, pagination, and reload persistence

## Day 13
- [x] Follow-up actions (owner, due date, complete/reopen), tracked separately
      from the timeline with their own timeline events
- [x] Optimistic comment posting with rollback on failure
- [x] Observer role is read-only end to end — enforced server-side and in
      both the list and detail views, including a concurrency test closing
      the "two observers claim at once" race with a Postgres advisory lock
- [x] Flaky real-time e2e test root-caused (resource contention under
      parallel workers, not a synchronization bug) and fixed
- [x] Full server + e2e suites green; verified against the live deployed
      app, not just locally

## Day 14
- [x] Declared the `session` table in Prisma (matching the existing
      hand-written migration exactly) so a future `migrate dev` can't
      propose dropping it
- [x] Replaced the single-instance-only in-memory real-time broadcast with
      Postgres `LISTEN`/`NOTIFY` pub/sub — verified with a test that kills
      the listener's connection mid-run and confirms it reconnects and
      keeps delivering
- [x] Structured, secret-free request/error logging
- [x] Seed data covers two demo accounts (admin + member) so multi-person
      features (owner picker, observer mode) are visible without a
      workaround
- [x] Migrations and seed verified from a clean database twice in a row
      (idempotency), not just against the existing dev database
- [x] README rewritten: current feature set, architecture/decisions,
      local setup, known limitations, 90-second demo script

## Post-sprint addition — team membership management (2026-12-28)

Built after the 30-day plan's Day 14 close-out, at explicit request —
not part of the original scope, logged here for an honest history
rather than folded into Day 14 above.

- [x] Admin-only API to add an existing user to a team by email, change
      a member's role, and remove a member — guarded against stranding a
      team with zero admins
- [x] Admin-only "Manage team" view on the client
- [x] Hardened after a review caught real gaps: atomic add (no
      check-then-insert race), an advisory lock around the last-admin
      guard (closes a concurrent-demote/remove race), cleanup of active
      role claims and follow-up ownership when a member is removed, and
      a stale-admin-UI fix for self-demote/self-removal
- [x] 12 new server tests (98 total) and 3 new e2e tests (17 total),
      including simulated-concurrency tests run against real Postgres
