import type { Request, Response } from 'express'
import { getValidated } from '../middleware/validate'
import { broadcastIncidentUpdate } from '../realtime/incidentStream'
import * as eventsService from '../services/eventsService'
import type { incidentIdParamsSchema } from '../schemas/incident'
import type { createCommentSchema } from '../schemas/event'
import type { Infer } from '../middleware/validate'

export async function list(req: Request, res: Response) {
  const params = getValidated<Infer<typeof incidentIdParamsSchema>>(req, 'params')
  const events = await eventsService.listEvents(params.teamId, params.id)
  res.status(200).json({ items: events })
}

export async function createComment(req: Request, res: Response) {
  const params = getValidated<Infer<typeof incidentIdParamsSchema>>(req, 'params')
  const body = getValidated<Infer<typeof createCommentSchema>>(req, 'body')

  // The actor is always the signed-in user from the session — never taken
  // from the request body, which a client could otherwise spoof to post a
  // comment as someone else. The Zod schema also strips any `actorId` the
  // body might contain before it ever gets here.
  const result = await eventsService.createComment(
    params.teamId,
    params.id,
    req.currentUser!.id,
    body.message,
    body.idempotencyKey,
  )

  // No need to broadcast a replay — nothing actually changed for anyone
  // else watching, it's just confirming the original post to the same
  // client that sent it twice.
  if (!result.replayed) broadcastIncidentUpdate(params.id)

  res.status(result.replayed ? 200 : 201).json(result.event)
}
