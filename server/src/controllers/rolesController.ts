import type { Request, Response } from 'express'
import { getValidated } from '../middleware/validate'
import * as rolesService from '../services/rolesService'
import type { roleClaimParamsSchema } from '../schemas/role'
import type { incidentIdParamsSchema } from '../schemas/incident'
import type { Infer } from '../middleware/validate'

export async function list(req: Request, res: Response) {
  const params = getValidated<Infer<typeof incidentIdParamsSchema>>(req, 'params')
  const claims = await rolesService.listRoleClaims(params.teamId, params.id)
  res.status(200).json({ items: claims })
}

export async function claim(req: Request, res: Response) {
  const params = getValidated<Infer<typeof roleClaimParamsSchema>>(req, 'params')
  const result = await rolesService.claimRole(params.teamId, params.id, params.role, req.currentUser!.id)
  res.status(result.alreadyHeld ? 200 : 201).json(result.claim)
}

export async function release(req: Request, res: Response) {
  const params = getValidated<Infer<typeof roleClaimParamsSchema>>(req, 'params')
  const isAdmin = req.membership?.role === 'ADMIN'
  const claim = await rolesService.releaseRole(params.teamId, params.id, params.role, req.currentUser!.id, isAdmin)
  res.status(200).json(claim)
}
