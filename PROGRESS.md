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

## Day 15 — P0 hardening + publish (2026-12-29)

Driven by a security-audit pass on the existing codebase. Scope fenced
to these P0 items plus packaging; no new features.

- [x] Exact-origin allowlist (`CLIENT_ORIGINS`) replacing
      reflect-any-origin CORS, fails closed in production; separate
      Origin/Referer check on every mutating route (Referer only stands
      in when Origin is absent and itself matches the allowlist)
- [x] Auth hardening: IP+email-keyed rate limiting on login/signup
      (correct behind Render's trust proxy, verified not spoofable via
      forwarded headers), session regeneration on login/signup (old
      session id verified invalid afterward), logout clears the cookie
      as well as destroying the session, timing-safe missing-vs-wrong-
      password handling via a dummy bcrypt compare
- [x] Bounded (≤30s) SSE revalidation: an open stream now periodically
      re-checks session and team membership and closes itself if either
      is no longer valid; timer verified to actually stop on shutdown
- [x] Closed remaining concurrency races: status/severity changes and
      follow-up complete/reopen now run inside an advisory-lock-guarded
      transaction; comment idempotency's concurrent-same-key race now
      returns the original row or a 409 instead of a 500 — all verified
      with real concurrent-request tests against Postgres
- [x] Soft-delete/archive: incidents are archived (`deletedAt`/
      `deletedById`), never hard-deleted — history (events, role
      claims, follow-ups) survives; archived incidents 404 everywhere
      except they disappear from the list; admin-only, idempotent on
      repeat archive
- [x] 31 new server tests (129 total); e2e suite updated for
      archive (still 17 total, one test's assertions changed)
- [x] README: live demo + screenshot near the top, exact final test
      counts, demo-cleanup warning on the 90-second script, new
      architecture/decisions paragraphs for all of the above, known
      limitations reviewed for staleness
- [x] Resume bullets and a 2-3 minute walkthrough script
      (`docs/resume-bullets.md`) matching the final built-and-tested
      system — no users/adoption/instant-results claims

## Day 16 — Final QA and freeze (2026-12-29)

Buffer/freeze day: QA only, fix only what QA actually found, no new
features. Full checklist run across repo truth, automated tests, manual
browser QA (desktop, 375px mobile, keyboard), and production smoke.

- [x] Repo truth: clean tree, linear history, no stale hard-delete/test-
      count references, secret scan clean (only synthetic test fixtures
      and documented placeholders)
- [x] Automated verification: server 129/129, client typecheck + build
      clean, e2e 17/17, fresh-DB migrate-deploy-and-seed run twice
      against the shadow DB (idempotent — no pending migrations and no
      duplicate rows on the second pass), real dev DB untouched
- [x] Manual browser QA across desktop + 375px mobile + keyboard: auth,
      team switching, role claiming (commander+responder same user,
      observer exclusivity, admin bypass, resolved-incident block),
      follow-up CRUD, archive confirm/admin-only/404-after, filter
      empty-state, tab order — no real bugs found; two apparent issues
      from the first QA pass turned out to be test-script mistakes, not
      product bugs (confirmed by rereading the relevant source)
- [x] One stale e2e test title fixed (said "delete", tested "archive")
      — cosmetic, not a behavior change
- [x] README audited top to bottom as a cold reader: added two missing
      "what it does" bullets (team membership management, archive) and
      five missing "known limitations" bullets (no assignee/My
      incidents, no search/sort beyond filters, no deep-link routing,
      no AI/attachments/comment-edit/webhooks/runbooks/postmortem,
      shared-demo-is-mutable warning) that Day 15's README write-up had
      missed; fixed one stale "delete propagation" wording in the local
      test-running instructions
- [x] Production smoke (non-mutating first, then one disposable
      incident, archived and verified cleanup): health, both demo
      logins, exactly one seeded incident visible to both, Manage team
      visible to admin/absent in effect for member (403 on mutation),
      timeline/roles/follow-ups/owner-picker-source correct, CORS
      allowed/disallowed, SSE connects, clean logout both — all passed
- [x] Local QA test data (10 throwaway accounts/teams) cleaned up from
      the local dev database afterward
- [x] Freeze decision: IncidentOps is feature-complete as portfolio
      proof. Any AI/RAG work is a separate, standalone project — not
      added here.
