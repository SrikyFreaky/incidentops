# Resume bullets

Pick 2-4 depending on space. All of these describe behavior that's
actually implemented and tested (see `README.md` for the full picture).

- Built IncidentOps, a full-stack incident management tool (React/
  TypeScript, Node/Express, PostgreSQL/Prisma) with live updates via
  Server-Sent Events and Postgres `LISTEN`/`NOTIFY`, deployed and
  covered by 129 server tests and 17 Playwright end-to-end tests.
- Designed and implemented a two-axis authorization model (team
  membership + per-incident role claims) with server-side team scoping
  on every route and append-only event-sourced audit history.
- Closed a set of concurrency bugs with Postgres advisory locks and
  unique-constraint-based idempotency: eliminated duplicate timeline
  events and double-write races on status/severity changes, follow-up
  completion, and comment posting, verified with concurrent-request
  tests run against real Postgres.
- Hardened authentication and request handling: rate-limited login/
  signup (IP+email keyed, safe behind a reverse proxy), session
  regeneration to close a session-fixation window, timing-safe
  credential checks, and an exact-origin allowlist (CORS + Origin
  header check) that fails closed in production.
- Replaced hard-delete with a soft-delete/archive model to preserve
  incident audit history, with admin-only authorization and a
  bounded-latency (≤30s) session/membership revalidation loop for
  already-open real-time connections.

## 2-3 minute walkthrough script

Use this when asked to demo the project live or narrate a recording.
It matches what's actually built — no claims about users, adoption, or
production traffic; this is a solo portfolio project on free-tier
hosting.

**0:00-0:20 — What it is and why.** "IncidentOps is a small incident
management tool — the kind of thing a team uses to track an outage from
first report to resolution. Most tools in this space are either heavy
platforms like PagerDuty or just a shared doc. I built a focused
version: timeline, roles, live updates, and follow-ups, nothing more."

**0:20-0:50 — Core loop.** Log in as the demo admin, open the seeded
incident. Claim the commander role, post a comment, change the
severity — point out each shows up on the timeline immediately, in
order, because every state change is an append-only event, not a
mutated field.

**0:50-1:20 — Real-time.** Open the same incident in a second window.
Post a comment in the first; it appears in the second without
reloading. Explain briefly: a write publishes over Postgres `NOTIFY`,
every server instance holds a `LISTEN` connection and forwards an
"something changed" signal over SSE, and the client just refetches —
so the database stays the single source of truth and a duplicate
signal is harmless.

**1:20-1:50 — Roles and permissions.** Switch to the demo member
account, claim the observer role on the same incident, and show that
mutating controls (status, severity, archive) disappear for an
observer and for a non-admin, respectively — enforced server-side, not
just hidden in the UI.

**1:50-2:30 — What I'd call out in an interview.** Mention the
concurrency work (advisory locks + idempotency keys closing real race
windows, tested with actual concurrent requests against Postgres), the
soft-delete/archive design (nothing is ever hard-deleted, so the audit
trail survives), and the auth/CORS hardening (rate limiting, session
regeneration, an origin allowlist that fails closed). Close with what's
honestly not built: no notifications/SLA tracking, no invite-by-email
flow, and the real-time revocation window is bounded at 30 seconds, not
instant — a deliberate, documented tradeoff, not an oversight.
