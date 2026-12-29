import type { Request, Response } from 'express'
import { getValidated } from '../middleware/validate'
import * as teamsService from '../services/teamsService'
import type { addTeamMemberSchema, createTeamSchema, updateMemberRoleSchema } from '../schemas/team'
import type { Infer } from '../middleware/validate'

export async function create(req: Request, res: Response) {
  const body = getValidated<Infer<typeof createTeamSchema>>(req, 'body')
  const team = await teamsService.createTeam(body.name, req.currentUser!.id)
  res.status(201).json(team)
}

export async function listMine(req: Request, res: Response) {
  const teams = await teamsService.listTeamsForUser(req.currentUser!.id)
  res.status(200).json({ items: teams })
}

export async function listMembers(req: Request, res: Response) {
  const teamId = req.params.teamId as string
  const members = await teamsService.listTeamMembers(teamId)
  res.status(200).json({ items: members })
}

export async function addMember(req: Request, res: Response) {
  const teamId = req.params.teamId as string
  const body = getValidated<Infer<typeof addTeamMemberSchema>>(req, 'body')
  const member = await teamsService.addTeamMember(teamId, body.email, body.role)
  res.status(201).json(member)
}

export async function updateMemberRole(req: Request, res: Response) {
  const teamId = req.params.teamId as string
  const userId = req.params.userId as string
  const body = getValidated<Infer<typeof updateMemberRoleSchema>>(req, 'body')
  const member = await teamsService.updateMemberRole(teamId, userId, body.role)
  res.status(200).json(member)
}

export async function removeMember(req: Request, res: Response) {
  const teamId = req.params.teamId as string
  const userId = req.params.userId as string
  await teamsService.removeMember(teamId, userId)
  res.status(204).send()
}
