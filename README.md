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
- Team admins manage who's on the team (add by email, change role, remove)
- Admins can archive an incident instead of deleting it — its full
  history stays intact, it just leaves the active list

## Why

Most incident tools are either too heavy (PagerDuty, big Slack integrations)
or just a spreadsheet. This is a smaller, focused version that only does the
timeline + roles + live updates + follow-ups part.

![Incident detail view showing the timeline, per-incident role claims (commander/responder/observer), severity controls, and the follow-up form](docs/screenshot.png)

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

This walks through the live demo above, which is shared and read-mostly:
avoid creating throwaway incidents/teams there, and don't archive the
seeded demo incident — archiving is permanent in the sense that it
removes the incident from the list for everyone watching that demo. If
you want to poke at mutations more freely (archiving, team membership
changes, etc.), sign up your own account and team instead of using the
shared demo logins.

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

- Server: 129 tests (`cd server && npm test`) — covers auth, team scoping
  (session → 401, non-member → 403, other team's resource → 404), role
  claiming/releasing including a real concurrent-request test against
  Postgres, comment idempotency (including concurrent same-key requests),
  follow-up CRUD, soft-delete/archive behavior (admin-only, member
  blocked, archived incidents 404 across every sub-resource, history
  retained), concurrent status/severity/follow-up-completion races run
  against real Postgres, the SSE broadcast path including a
  forced-reconnect test and the 30-second revalidation lifecycle
  (removed-member and logged-out-session streams closing, the timer
  actually stopping on shutdown), the CORS/Origin allowlist (allowed,
  disallowed, missing-origin, production fail-closed, Referer-can't-
  bypass-Origin), auth hardening (rate limiting including behind a
  trusted reverse proxy, session regeneration including that the old
  session id stops working, logout cookie-clearing, timing-safe
  missing-vs-wrong-password), structured-logging checks that confirm
  nothing sensitive is ever logged, and team-membership management
  (admin-only add/role-change/remove, a simulated concurrent-add race
  and a simulated concurrent last-admin-demote/remove race run against
  real Postgres, and cleanup of role claims/follow-up ownership on
  removal).
- End-to-end: 17 Playwright tests (`cd e2e && npm test`) — covers
  optimistic UI + rollback, focus management, real-time propagation
  across two browser windows including reconnect/catch-up after a
  dropped connection and archive propagation, filters/pagination/reload
  persistence, the observer-role read-only UI, and the admin-only team
  members view (add/promote/remove, non-admin hiding, and self-demote
  state consistency).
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
- A removed team member or a logged-out session can keep receiving live
  incident updates over an already-open stream for up to 30 seconds
  before it's revoked — see
  [Bounded SSE revocation](#architecture-and-decisions) above.
- No incident assignee, "My incidents," or unassigned queue —
  coordination is entirely the commander/responder/observer role claims
  plus follow-up owners, not a separate assignment system.
- No search, sort, or saved views beyond the status/severity filters and
  cursor-based load-more.
- No deep-link routing to a specific incident's detail view — it's
  reached by navigating there from the list within the same session, not
  a shareable URL.
- No AI/RAG features, similar-incident suggestions, attachments, comment
  editing or deletion, webhook ingestion, runbooks, or postmortem export.
- The public demo accounts are shared and read-mostly: anyone can mutate
  that data, so don't archive the seeded incident, and use your own
  account/team for throwaway experimentation (see the demo script above).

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

**Status/severity/follow-up concurrency.** Changing an incident's status
or severity, or completing/reopening a follow-up, runs inside a
transaction holding a Postgres advisory lock scoped to the incident (or
the follow-up), so two simultaneous requests for the same change can't
both read the old state, both decide it's a real transition, and both
write a duplicate timeline event. The lock also turns a redundant
concurrent request (e.g. two clicks landing at once) into a clean no-op
rather than a second event or a 500. Comment idempotency uses a
different pattern for the same problem: two concurrent requests with the
same idempotency key both attempt the insert, the unique constraint
rejects whichever loses the race, and that one refetches and returns the
winner's row (same response as the winner if the message matches, a 409
if it doesn't) instead of erroring out.

**Soft-delete/archive.** Incidents are never actually deleted. Archiving
sets `deletedAt`/`deletedById` on the row instead of a hard delete, so
the timeline, role-claim history, and follow-ups all survive — the audit
trail an incident leaves behind outlives the incident being "closed out"
of the active list. Every read path (list, detail, events, roles,
follow-ups, the SSE stream) filters out archived incidents, so an
archived incident disappears from the list and 404s everywhere else,
without anyone needing to also go delete its related rows. Archiving is
admin-only; the underlying write is an `updateMany` scoped to
`deletedAt: null`, which doubles as the concurrency guard — a second,
simultaneous archive attempt (or a repeat archive of an already-archived
incident) just matches zero rows and 404s, rather than erroring or
double-writing.

**CORS and CSRF.** The API used to reflect any Origin header back with
`credentials: true` — convenient in dev, but it meant any site could make
a credentialed cross-origin request and have the browser trust the
response. It now checks every browser-sent origin (cross-origin CORS
requests, and the Origin/Referer header on every mutating request)
against an exact allowlist (`CLIENT_ORIGINS`), and refuses to start in
production if that allowlist isn't set. The second check matters
separately from CORS: CORS only stops a cross-site page from *reading*
a response, not from *sending* a simple credentialed POST in the first
place — the Origin check on mutating routes closes that gap.

**Auth hardening.** Login/signup are rate-limited (by IP + the attempted
email, so one brute-forced account on a shared IP doesn't lock out
everyone else on it). Both regenerate the session id before trusting the
request enough to set `userId` on it, closing a session-fixation window
where a pre-existing (possibly attacker-supplied) session cookie could
otherwise just become an authenticated one in place. Logging out clears
the cookie as well as destroying the session server-side. A login
attempt for an email with no account now still runs a full bcrypt
compare (against a fixed, non-credential dummy hash) before responding,
so "no such email" and "wrong password" take the same time and return
the same response — without this, the faster response on a nonexistent
email would let an attacker enumerate which emails have accounts purely
from timing.

**Bounded SSE revocation.** An already-open incident stream doesn't
automatically learn about a logout or a team-membership removal that
happens after it connects — the session it captured at connect time is a
snapshot, and the connection itself isn't told "the thing you were
watching is now off-limits." Every open stream now periodically
re-validates its session and team membership (and that the incident
itself still exists), closing itself if either check fails. That check
runs at most every 30 seconds — a removed member or a logged-out session
can keep receiving live signals for up to that long, which is a
deliberate, documented tradeoff against re-checking on every single
event.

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

`CLIENT_ORIGINS` (see `server/.env.example`) is also production-only —
it's the exact, comma-separated allowlist of browser origins allowed to
make credentialed requests against the API (both for CORS and for the
Origin check on mutating routes). The server refuses to start in
production without it set, the same fail-closed treatment as
`LISTEN_DATABASE_URL`, rather than falling back to anything permissive.
Locally, the Vite dev server's origin is always trusted, so this stays
unset in local dev.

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
browser windows (comment/role-claim/archive propagation, and reconnect
catch-up after a dropped connection). It starts the client and server
for you, so just make sure your local Postgres (and `server/.env`) are
set up first:

```
cd e2e
npm install
npm test
```
