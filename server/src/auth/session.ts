import ConnectPgSimple from 'connect-pg-simple'
import session from 'express-session'
import type { Request } from 'express'
import { Pool } from 'pg'

// A separate, plain `pg` pool just for the session store — Prisma doesn't
// expose its own connection pool for arbitrary libraries to share, and
// connect-pg-simple needs a `pg.Pool` specifically.
const sessionPool = new Pool({ connectionString: process.env.DATABASE_URL })

const PgSession = ConnectPgSimple(session)

// Express-session's default cookie name. Called out as its own constant
// so logout's `res.clearCookie` can't drift from what the session
// middleware actually sets.
export const SESSION_COOKIE_NAME = 'connect.sid'

// Shared between session creation and logout: `clearCookie` only removes
// a cookie whose name/path/domain match what was set, so this is the one
// place that decides those attributes.
export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  // In production the client and API live on different Render domains —
  // a genuinely cross-site request from the browser's point of view.
  // Browsers refuse to send a cookie cross-site unless it's both
  // `Secure` and `SameSite=None`; in local dev (same-site, plain http)
  // the defaults (`secure: false`, `sameSite: 'lax'`) are what actually
  // work instead.
  secure: process.env.NODE_ENV === 'production',
  sameSite: (process.env.NODE_ENV === 'production' ? 'none' : 'lax') as 'none' | 'lax',
  maxAge: 1000 * 60 * 60 * 24 * 7, // 7 days
}

export function createSessionMiddleware() {
  const secret = process.env.SESSION_SECRET
  if (!secret) throw new Error('SESSION_SECRET must be set.')

  return session({
    name: SESSION_COOKIE_NAME,
    store: new PgSession({
      pool: sessionPool,
      // The `session` table is created by a hand-written Prisma migration
      // (prisma/migrations/.../add_session_table), not by this option.
      // `createTableIfMissing: true` creates it lazily on the server's
      // first request instead — which races: the very first request to a
      // fresh environment can 500 while that creation is still in flight.
      // Found this the hard way testing locally. The table always exists
      // before the app serves traffic now, so this stays off.
      createTableIfMissing: false,
    }),
    secret,
    resave: false,
    saveUninitialized: false,
    cookie: SESSION_COOKIE_OPTIONS,
  })
}

// Promisified wrappers around express-session's callback-style API.
// Login/signup both need to regenerate the session id *before* trusting
// the request enough to set `userId` on it — otherwise a session id an
// attacker already knows (planted via an unauthenticated response, e.g.
// session fixation) would simply become an authenticated one in place.
export function regenerateSession(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => (err ? reject(err) : resolve()))
  })
}

// Called explicitly after setting `userId` rather than relying on
// express-session's end-of-response auto-save, so the response is never
// sent (and the new cookie never handed to the client) before the store
// has actually persisted the session — closing the same kind of race
// `createTableIfMissing: false` above was written to avoid.
export function saveSession(req: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.save((err) => (err ? reject(err) : resolve()))
  })
}
