import type { NextFunction, Request, Response } from 'express'

// One structured JSON line per request, logged only after the response
// finishes (so the real status code is known). Deliberately logs a
// closed, fixed set of fields — never the request body, headers, or
// query string — so a login/signup payload (password) or a session
// cookie can never end up in here just because some future field got
// added upstream without this being updated to match.
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const start = process.hrtime.bigint()
  // Captured now, not read lazily inside 'finish' below — a mounted
  // sub-router rewrites `req.path`/`req.url` for the duration of its own
  // handling and only restores it on the way back out, so reading it
  // this early (before any router gets a turn) is what guarantees this
  // is always the real full path, not whatever the innermost router
  // happened to see.
  const method = req.method
  const path = req.path

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000
    const entry = {
      ts: new Date().toISOString(),
      level: res.statusCode >= 500 ? 'error' : 'info',
      method,
      path,
      status: res.statusCode,
      durationMs: Math.round(durationMs),
      userId: req.currentUser?.id ?? null,
    }
    console.log(JSON.stringify(entry))
  })

  next()
}
