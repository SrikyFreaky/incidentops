# IncidentOps

A small incident management tool for teams to track outages in real time.

## What it does

- Teams create incidents when something breaks, set a severity, and track
  status through investigation to resolution
- Responders claim a per-incident role (commander/responder/observer),
  post timestamped comments, and change severity/status as things develop
- Everyone watching an incident sees updates live, no refreshing
- Follow-up actions (with an owner and due date) get tracked separately
  from the main timeline and can be completed/reopened
- Filtering, pagination, and local state survive a reload

## Why

Most incident tools are either too heavy (PagerDuty, big Slack integrations)
or just a spreadsheet. This is a smaller, focused version that only does the
timeline + roles + live updates + follow-ups part.

## Live demo

- App: https://incidentops-client.onrender.com
- API: https://incidentops-api-1o19.onrender.com

Demo login: `demo@example.com` / `demo password 123` (admin) or
`demo-member@example.com` / `demo member password 123` (plain member —
use this one to see what a non-admin sees, e.g. the follow-up owner
picker or observer-only read-only mode). Or sign up your own account and
create a team. Both services are on free-tier hosting and spin down
after inactivity, so the first request after a while may take ~30s to
wake up.

### 90-second demo script

1. Log in as the demo admin. The incident list loads with one seeded
   incident ("Checkout API returning 500s") — filter by severity/status
   to show server-side filtering, not a client-side search box.
2. Open it. Claim the commander role, post a comment, and change the
   severity — each shows up on the timeline immediately, in order.
3. Open the same incident in a second browser window/tab, logged in as
   the demo admin again. Post a comment in the first window; watch it
   appear in the second without reloading — that's the SSE + Postgres
   `LISTEN`/`NOTIFY` real-time path.
4. Add a follow-up action and assign it to the demo member as owner, to
   show the owner picker is populated from real team membership.
5. Log in as the demo member in a separate window. Claim the observer
   role on the same incident and show that status-change controls
   disappear for them (both in the list and detail views) — observers
   are read-only by design.
6. Log out of both.

## Stack

- React + Vite + TypeScript (frontend)
- Node.js + Express + Prisma (backend API)
- PostgreSQL (database), via Supabase in production
- Server-Sent Events + Postgres `LISTEN`/`NOTIFY` for live updates

## Status

Deployed and working end to end: sign up, create a team, report an
incident, claim a role, comment, change severity/status, track a
follow-up to completion, and see all of it update live in a second
browser window — all backed by a real hosted Postgres database. See
[Live demo](#live-demo) above.

### Tests

- Server: 98 tests (`cd server && npm test`) — covers auth, team scoping
  (session → 401, non-member → 403, other team's resource → 404), role
  claiming/releasing including a real concurrent-request test against
  Postgres, comment idempotency, follow-up CRUD and FK cascade behavior,
  the SSE broadcast path including a forced-reconnect test,
  structured-logging checks that confirm nothing sensitive is ever
  logged, and team-membership management (admin-only add/role-change/
  remove, a simulated concurrent-add race and a simulated concurrent
  last-admin-demote/remove race run against real Postgres, and cleanup
  of role claims/follow-up ownership on removal).
- End-to-end: 17 Playwright tests (`cd e2e && npm test`) — covers
  optimistic UI + rollback, focus management, real-time propagation
  across two browser windows including reconnect/catch-up after a
  dropped connection, filters/pagination/reload persistence, the
  observer-role read-only UI, and the admin-only team members view
  (add/promote/remove, non-admin hiding, and self-demote state
  consistency).
- Client: no dedicated unit test suite yet — correctness there is
  covered by TypeScript (`cd client && npx tsc --noEmit`) and the e2e
  suite above.

### Known limitations / not built yet

- No invite email: a team admin can add an existing account to the team
  by email from the "Manage team" view (and change their role, or remove
  them), but the target account has to already exist — there's no
  sign-up-via-invite flow, so you can't invite someone who hasn't signed
  up yet. Adding by email is also an implicit "does this email have an
  account" oracle, available to any team admin — acceptable for a demo,
  but a real product would rate-limit or avoid confirming that either
  way.
- No notifications (email/Slack/etc.) and no SLA tracking.
- A single incident's timeline has no pagination or limit — it's fine at
  demo scale but would need one for an incident with a very long history.
- Both demo services are free-tier and spin down when idle; this isn't
  running for real production traffic.
- Live updates are a "something changed, go refetch" signal, not
  guaranteed, ordered delivery of every event — see
  [Real-time updates](#real-time-updates) below for why that's a
  deliberate choice, not a gap.

## Architecture and decisions

A few of the choices underneath the UI, in case they're useful context:

**Two separate authorization axes.** Team membership (`ADMIN`/`MEMBER`)
answers "can you touch this team's incidents at all." Per-incident role
claims (`COMMANDER`/`RESPONDER`/`OBSERVER`) answer "what are you doing on
*this* incident" — a plain member can commander one incident and observe
another. Every incident route checks team membership server-side before
anything else (actor always comes from the session, never the request
body), independent of whatever role claim may or may not exist.

**Append-only timeline.** `IncidentEvent` rows are never updated or
deleted — status changes, comments, role claims/releases, and severity
changes are all just new rows. The current-state tables (`Incident`,
`IncidentRoleClaim`, `ActionItem`) answer "what's true right now" without
replaying history; the event log is the audit trail for "when and by
whom."

**Idempotent comment posting.** Comments carry a client-supplied
idempotency key, enforced with a unique constraint on
`(incidentId, idempotencyKey)`. A retried request (flaky network, double
click) replays the existing event instead of creating a duplicate.

**Optimistic UI with rollback.** Comment posting and role actions update
the UI immediately and roll back to the server's actual state if the
request fails, rather than waiting on a round trip for every keystroke's
worth of feedback.

**Server-side filtering and cursor pagination.** Incident lists are
filtered and paginated on the server (not fetched-and-filtered
client-side), using a monotonic `seq` column as the cursor so pages stay
stable even as new incidents are created concurrently.

**Real-time updates.** The client subscribes to a per-incident SSE
stream. A broadcast is deliberately just `{ incidentId }`, not the actual
change — the client reacts by refetching through the normal REST
endpoints, so the database stays the single source of truth and a
duplicate or out-of-order signal is harmless (one extra refetch, never
wrong state). On the backend, a write publishes via Postgres
`pg_notify()`; every running server instance holds a dedicated `LISTEN`
connection and forwards the signal to whichever clients are connected to
*that* instance. This is what makes delivery work across more than one
instance — a plain in-memory broadcast registry (the original
implementation) would silently miss subscribers connected to a different
instance. `NOTIFY`/`LISTEN` needs a real session-scoped Postgres
connection, which a transaction-mode connection pooler can't hold open —
in production this needs a separate pooler connection string (session
mode, not transaction mode) set as `LISTEN_DATABASE_URL`; the app only
needs it in production, since local Postgres has no pooler distinction.
On disconnect, the client also catches up on anything it missed by
refetching once it reconnects.

**Role-claim concurrency.** Claiming a role is guarded two ways: a
Postgres advisory lock inside the claiming transaction (so two
simultaneous claims for the same incident+role can't both think they won)
and a hand-written partial unique index (`WHERE "releasedAt" IS NULL`)
enforcing at most one active holder per incident+role, which Prisma's
schema language can't express declaratively.

**Team membership management.** Adding a member attempts the insert
directly and turns a unique-constraint violation into a clean 409,
rather than checking-then-inserting (which would leave a race window
between two simultaneous adds for the same person). Changing a role or
removing a member runs inside a transaction holding a Postgres advisory
lock scoped to the team, so two admins can't simultaneously demote/
remove each other past the "a team needs at least one admin" guard —
without that lock, each could pass the check before either commits.
Removing a member also releases any active incident role claim they
hold on that team's incidents and clears their ownership on any
follow-up, in the same transaction, so a removed member never looks
like they still hold a role or own an open follow-up on a team they're
no longer on.

**Follow-up actions.** A separate current-state table
(`ActionItem`), not folded into the event log, because "what's the open
follow-up list right now" is a different question than "what happened,
and when" — the matching `FOLLOW_UP_*` timeline events are the audit
trail for the second question, not a duplicate of the first.

## Running locally

Requires a local PostgreSQL instance.

### 1. Database

Create a database and a role for the app to use, then create a second
database for Prisma's shadow database (used only for generating migrations):

```sql
CREATE ROLE incidentops_app WITH LOGIN PASSWORD 'choose-a-password';
CREATE DATABASE incidentops OWNER incidentops_app;
CREATE DATABASE incidentops_shadow OWNER postgres;
```

### 2. Server

```
cd server
npm install
cp .env.example .env   # fill in DATABASE_URL, SHADOW_DATABASE_URL, SESSION_SECRET
npx prisma migrate deploy
npm run seed            # creates a demo user + team + sample incident
npm run dev              # http://localhost:4000
```

Demo login after seeding: `demo@example.com` / `demo password 123`.

`LISTEN_DATABASE_URL` (see `server/.env.example`) is production-only —
local Postgres has no connection pooler, so `DATABASE_URL` alone already
supports the real-time feature's `LISTEN`/`NOTIFY` locally. The server
refuses to start in production without `LISTEN_DATABASE_URL` set, so it
can't silently fall back to a pooler connection that can't actually hold
`LISTEN` open.

### 3. Client

```
cd client
npm install
cp .env.example .env    # defaults to http://localhost:4000, change if needed
npm run dev              # http://localhost:5173
```

### Running tests

The server has its own test database — see `server/.env.example` for the
shape, point `DATABASE_URL` in `server/.env.test` at a separate database
before running:

```
cd server
npm test
```

There's also an end-to-end suite covering real-time updates across two
browser windows (comment/role-claim/delete propagation, and reconnect
catch-up after a dropped connection). It starts the client and server
for you, so just make sure your local Postgres (and `server/.env`) are
set up first:

```
cd e2e
npm install
npm test
```
