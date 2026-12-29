import { ipKeyGenerator, rateLimit } from 'express-rate-limit'
import type { Request } from 'express'

// Keyed by IP + the email being attempted, not IP alone — a shared
// office/NAT IP shouldn't lock every other account's login attempts out
// just because one email on that IP is being brute-forced, and the limit
// naturally expires after the window rather than permanently banning
// anything, so the shared demo account can't be locked out for good.
// `ipKeyGenerator` (not raw `req.ip`) normalizes IPv6 addresses to their
// /64 subnet — otherwise a client that gets a new IPv6 address per
// request (common with privacy extensions) would never actually share a
// rate-limit bucket with itself.
function authRateLimitKey(req: Request): string {
  const email =
    typeof (req.body as { email?: unknown } | undefined)?.email === 'string'
      ? (req.body as { email: string }).email.trim().toLowerCase()
      : 'unknown'
  return `${ipKeyGenerator(req.ip ?? 'unknown-ip')}:${email}`
}

// Overridable so tests don't have to actually fire hundreds of requests
// (or wait out a 15-minute window) to prove the 429 path works.
const WINDOW_MS = Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000)
const MAX_ATTEMPTS = Number(process.env.AUTH_RATE_LIMIT_MAX ?? 10)

export const authRateLimiter = rateLimit({
  windowMs: WINDOW_MS,
  limit: MAX_ATTEMPTS,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: authRateLimitKey,
  handler: (_req, res) => {
    res.status(429).json({
      error: { code: 'TOO_MANY_REQUESTS', message: 'Too many attempts. Try again later.' },
    })
  },
})
