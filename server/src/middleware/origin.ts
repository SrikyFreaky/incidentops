import type { NextFunction, Request, Response } from 'express'
import { ApiError } from '../errors'

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export function parseOriginList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean)
}

// The exact set of browser origins allowed to make credentialed
// cross-origin requests against this API. Production has no implicit
// fallback — CLIENT_ORIGINS must name the deployed client exactly, or
// the server refuses to start, rather than silently reflecting whatever
// Origin shows up on a request the way `cors({ origin: true })` did.
export function resolveAllowedOrigins(): string[] {
  const configured = parseOriginList(process.env.CLIENT_ORIGINS)

  if (process.env.NODE_ENV === 'production') {
    if (configured.length === 0) {
      throw new Error(
        'CLIENT_ORIGINS must be set in production: a comma-separated list of exact ' +
          'client origins allowed to make credentialed requests (e.g. ' +
          '"https://incidentops-client.onrender.com").',
      )
    }
    return configured
  }

  // Outside production, always trust the local Vite dev server too, so
  // local dev keeps working without extra setup, on top of anything
  // explicitly configured (e.g. for the e2e suite's own base URL).
  return Array.from(new Set([...configured, 'http://localhost:5173', 'http://127.0.0.1:5173']))
}

function originFromHeaders(req: Request): string | undefined {
  if (req.headers.origin) return req.headers.origin.replace(/\/$/, '')
  const referer = req.headers.referer
  if (!referer) return undefined
  try {
    return new URL(referer).origin
  } catch {
    return undefined
  }
}

// Browser CORS alone doesn't stop a cross-site page from *sending* a
// credentialed, simple (form-encoded or otherwise non-preflighted) POST —
// it only stops that page's script from *reading* the response. That gap
// is the actual CSRF vector, so every mutating route additionally
// requires an Origin (or, failing that, Referer) header that matches the
// same allowlist CORS uses.
//
// Non-browser clients (curl, server-to-server callers, this project's
// own test suite) typically send no Origin header at all. Outside
// production that's let through, so local tooling keeps working without
// special-casing; in production every real client is the deployed
// browser app, which always sends Origin on a cross-origin request, so a
// mutation with a missing or mismatched Origin is rejected outright.
export function requireTrustedOrigin(allowedOrigins: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!MUTATING_METHODS.has(req.method)) {
      next()
      return
    }

    const origin = originFromHeaders(req)

    if (!origin) {
      if (process.env.NODE_ENV === 'production') {
        next(ApiError.forbidden('Missing Origin header.'))
        return
      }
      next()
      return
    }

    if (!allowedOrigins.includes(origin)) {
      next(ApiError.forbidden('Origin not allowed.'))
      return
    }

    next()
  }
}
