import { Client } from 'pg'
import dotenv from 'dotenv'
import path from 'node:path'

dotenv.config({ path: path.resolve(__dirname, '../../../server/.env') })

// Only ever points this helper at an obviously local database. Never
// logs the URL itself (even in the error it throws) — just whether the
// hostname passed, which is the only part that matters for the check.
// An allowlist of local hostnames is deliberately stricter than a
// denylist of "known cloud providers": a denylist only blocks the
// providers someone thought to list (Supabase today, something else
// tomorrow), while this refuses anything that isn't recognizably local,
// including every current and future hosted provider by default.
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])

// Exported only so the guard itself has a direct test, without needing
// a live database connection to exercise it.
export function assertLocalDatabase(connectionString: string | undefined): string {
  if (!connectionString) {
    throw new Error('testDb: DATABASE_URL is not set — refusing to run with no target database.')
  }

  let host: string
  try {
    host = new URL(connectionString).hostname
  } catch {
    throw new Error('testDb: DATABASE_URL is not a parseable connection string — refusing to run.')
  }

  if (!LOCAL_HOSTNAMES.has(host)) {
    throw new Error(
      'testDb: refusing to run against a non-local database host. This helper is test-only ' +
        'scaffolding for inserting a single membership row in local e2e runs, and must never touch ' +
        'a hosted/production database (Supabase or otherwise).',
    )
  }

  return connectionString
}

// Test-only scaffolding, not app functionality: the product has no
// invite/join feature, so every team an e2e test creates through the
// real UI has exactly one member (its creator, always ADMIN — see
// teamsService.createTeam). Some scenarios (owner picker with a
// distinct member, non-admin observer UI) need a second, non-admin
// member on an existing team. This inserts that one row directly
// against the same local dev database the e2e server points at, then
// everything else in the test still drives the real UI/API as normal.
export async function addTeamMember(
  teamId: string,
  userId: string,
  role: 'ADMIN' | 'MEMBER' = 'MEMBER',
): Promise<void> {
  const connectionString = assertLocalDatabase(process.env.DATABASE_URL)
  const client = new Client({ connectionString })
  await client.connect()
  try {
    // Exactly the one row this helper exists for — no other table is
    // ever touched here.
    await client.query(
      `INSERT INTO team_memberships (id, "teamId", "userId", role, "createdAt")
       VALUES ($1, $2, $3, $4, now())`,
      [crypto.randomUUID(), teamId, userId, role],
    )
  } finally {
    await client.end()
  }
}
