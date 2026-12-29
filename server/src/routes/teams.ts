import { Router } from 'express'
import * as teamsController from '../controllers/teamsController'
import { requireAuth, requireRole, requireTeamMembership } from '../middleware/auth'
import { validate } from '../middleware/validate'
import {
  addTeamMemberSchema,
  createTeamSchema,
  memberIdParamsSchema,
  teamIdParamsSchema,
  updateMemberRoleSchema,
} from '../schemas/team'

export const teamsRouter = Router()

teamsRouter.use(requireAuth)

teamsRouter.post('/', validate('body', createTeamSchema), teamsController.create)
teamsRouter.get('/', teamsController.listMine)

teamsRouter.get(
  '/:teamId/members',
  validate('params', teamIdParamsSchema),
  requireTeamMembership(),
  teamsController.listMembers,
)

teamsRouter.post(
  '/:teamId/members',
  validate('params', teamIdParamsSchema),
  validate('body', addTeamMemberSchema),
  requireTeamMembership(),
  requireRole('ADMIN'),
  teamsController.addMember,
)

teamsRouter.patch(
  '/:teamId/members/:userId',
  validate('params', memberIdParamsSchema),
  validate('body', updateMemberRoleSchema),
  requireTeamMembership(),
  requireRole('ADMIN'),
  teamsController.updateMemberRole,
)

teamsRouter.delete(
  '/:teamId/members/:userId',
  validate('params', memberIdParamsSchema),
  requireTeamMembership(),
  requireRole('ADMIN'),
  teamsController.removeMember,
)
