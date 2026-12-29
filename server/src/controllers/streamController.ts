import type { Request, Response } from 'express'
import { getValidated } from '../middleware/validate'
import * as incidentsService from '../services/incidentsService'
import { subscribe, unsubscribe } from '../realtime/incidentStream'
import type { incidentIdParamsSchema } from '../schemas/incident'
import type { Infer } from '../middleware/validate'

const HEARTBEAT_MS = 20_000

export async function stream(req: Request, res: Response) {
  const params = getValidated<Infer<typeof incidentIdParamsSchema>>(req, 'params')

  // Checked — and allowed to throw its normal 404 — before any SSE
  // headers go out. Once `res.writeHead` below has run, it's too late to
  // send a normal JSON error response if something's wrong.
  await incidentsService.getIncidentOrThrow(params.teamId, params.id)

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    // Tells Render's (and most reverse proxies') buffering layer not to
    // hold onto chunks waiting for a full buffer — without this, events
    // can sit unsent for a while before actually reaching the client.
    'X-Accel-Buffering': 'no',
  })
  res.write(': connected\n\n')

  subscribe(params.id, res, {
    incidentId: params.id,
    userId: req.currentUser!.id,
    teamId: params.teamId,
    sessionId: req.sessionID,
    sessionStore: req.sessionStore,
  })

  // An idle SSE connection behind a reverse proxy gets silently killed
  // after a timeout with no error on either side — the client believes
  // it's still connected but never hears anything again. A periodic
  // comment line (not a real event, the client ignores lines starting
  // with `:`) keeps the connection alive without the client having to
  // treat it as a signal to refetch anything.
  const heartbeat = setInterval(() => {
    try {
      res.write(': heartbeat\n\n')
    } catch {
      // Dead connection the 'close' event hasn't fired for yet — stop
      // writing to it; `unsubscribe` below still runs once 'close' does.
      clearInterval(heartbeat)
    }
  }, HEARTBEAT_MS)

  req.on('close', () => {
    clearInterval(heartbeat)
    unsubscribe(params.id, res)
  })
}
