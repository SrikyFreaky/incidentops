import type { Request, Response } from 'express'
import { getValidated } from '../middleware/validate'
import { broadcastIncidentUpdate } from '../realtime/incidentStream'
import * as incidentsService from '../services/incidentsService'
import type {
  changeSeveritySchema,
  changeStatusSchema,
  incidentIdParamsSchema,
  listIncidentsQuerySchema,
  newIncidentSchema,
  teamIncidentsParamsSchema,
} from '../schemas/incident'
import type { Infer } from '../middleware/validate'

export async function list(req: Request, res: Response) {
  const params = getValidated<Infer<typeof teamIncidentsParamsSchema>>(req, 'params')
  const query = getValidated<Infer<typeof listIncidentsQuerySchema>>(req, 'query')
  const result = await incidentsService.listIncidents(params.teamId, query, req.currentUser!.id)
  res.status(200).json(result)
}

export async function create(req: Request, res: Response) {
  const params = getValidated<Infer<typeof teamIncidentsParamsSchema>>(req, 'params')
  const body = getValidated<Infer<typeof newIncidentSchema>>(req, 'body')
  const incident = await incidentsService.createIncident(params.teamId, req.currentUser!.id, body)
  res.status(201).json(incident)
}

export async function getById(req: Request, res: Response) {
  const params = getValidated<Infer<typeof incidentIdParamsSchema>>(req, 'params')
  const incident = await incidentsService.getIncidentOrThrow(params.teamId, params.id)
  res.status(200).json(incident)
}

export async function changeStatus(req: Request, res: Response) {
  const params = getValidated<Infer<typeof incidentIdParamsSchema>>(req, 'params')
  const body = getValidated<Infer<typeof changeStatusSchema>>(req, 'body')
  const incident = await incidentsService.changeIncidentStatus(
    params.teamId,
    params.id,
    body.status,
    req.currentUser!.id,
  )
  broadcastIncidentUpdate(params.id)
  res.status(200).json(incident)
}

export async function changeSeverity(req: Request, res: Response) {
  const params = getValidated<Infer<typeof incidentIdParamsSchema>>(req, 'params')
  const body = getValidated<Infer<typeof changeSeveritySchema>>(req, 'body')
  const incident = await incidentsService.changeIncidentSeverity(
    params.teamId,
    params.id,
    body.severity,
    req.currentUser!.id,
  )
  broadcastIncidentUpdate(params.id)
  res.status(200).json(incident)
}

export async function remove(req: Request, res: Response) {
  const params = getValidated<Infer<typeof incidentIdParamsSchema>>(req, 'params')
  await incidentsService.removeIncident(params.teamId, params.id)
  // Anyone else watching this incident's stream needs to know it's gone
  // too — without this, a second window stays open on a detail view for
  // an incident that no longer exists until something else happens to
  // trigger a refetch. The subsequent refetch 404s on events/roles and
  // the incidents-list refetch (also triggered by the signal) removes it
  // from the list, which is what actually bounces the other window back.
  broadcastIncidentUpdate(params.id)
  res.status(204).send()
}
