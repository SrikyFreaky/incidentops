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
