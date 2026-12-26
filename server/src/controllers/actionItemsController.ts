import type { Request, Response } from 'express'
import { getValidated } from '../middleware/validate'
import { broadcastIncidentUpdate } from '../realtime/incidentStream'
import * as actionItemsService from '../services/actionItemsService'
import type { actionItemIdParamsSchema, createActionItemSchema } from '../schemas/actionItem'
import type { incidentIdParamsSchema } from '../schemas/incident'
import type { Infer } from '../middleware/validate'

export async function list(req: Request, res: Response) {
  const params = getValidated<Infer<typeof incidentIdParamsSchema>>(req, 'params')
  const items = await actionItemsService.listActionItems(params.teamId, params.id)
  res.status(200).json({ items })
}

export async function create(req: Request, res: Response) {
  const params = getValidated<Infer<typeof incidentIdParamsSchema>>(req, 'params')
  const body = getValidated<Infer<typeof createActionItemSchema>>(req, 'body')
  const item = await actionItemsService.createActionItem(params.teamId, params.id, req.currentUser!.id, body)
  broadcastIncidentUpdate(params.id)
  res.status(201).json(item)
}

export async function complete(req: Request, res: Response) {
  const params = getValidated<Infer<typeof actionItemIdParamsSchema>>(req, 'params')
  const item = await actionItemsService.completeActionItem(
    params.teamId,
    params.id,
    params.actionItemId,
    req.currentUser!.id,
  )
  broadcastIncidentUpdate(params.id)
  res.status(200).json(item)
}

export async function reopen(req: Request, res: Response) {
  const params = getValidated<Infer<typeof actionItemIdParamsSchema>>(req, 'params')
  const item = await actionItemsService.reopenActionItem(
    params.teamId,
    params.id,
    params.actionItemId,
    req.currentUser!.id,
  )
  broadcastIncidentUpdate(params.id)
  res.status(200).json(item)
}
