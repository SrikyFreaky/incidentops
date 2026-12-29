import { Router } from 'express'
import * as actionItemsController from '../controllers/actionItemsController'
import * as eventsController from '../controllers/eventsController'
import * as incidentsController from '../controllers/incidentsController'
import * as rolesController from '../controllers/rolesController'
import * as streamController from '../controllers/streamController'
import { blockActiveObserver, requireAuth, requireRole, requireTeamMembership } from '../middleware/auth'
import { validate } from '../middleware/validate'
import { actionItemIdParamsSchema, createActionItemSchema } from '../schemas/actionItem'
import { createCommentSchema } from '../schemas/event'
import {
  changeSeveritySchema,
  changeStatusSchema,
  incidentIdParamsSchema,
  listIncidentsQuerySchema,
  newIncidentSchema,
  teamIncidentsParamsSchema,
} from '../schemas/incident'
import { roleClaimParamsSchema } from '../schemas/role'

// Mounted at /api/v1/teams/:teamId/incidents — mergeParams lets this
// router see the parent router's :teamId.
export const incidentsRouter = Router({ mergeParams: true })

incidentsRouter.use(requireAuth, requireTeamMembership())

incidentsRouter.get(
  '/',
  validate('params', teamIncidentsParamsSchema),
  validate('query', listIncidentsQuerySchema),
  incidentsController.list,
)

incidentsRouter.post(
  '/',
  validate('params', teamIncidentsParamsSchema),
  validate('body', newIncidentSchema),
  incidentsController.create,
)

incidentsRouter.get(
  '/:id',
  validate('params', incidentIdParamsSchema),
  incidentsController.getById,
)

incidentsRouter.patch(
  '/:id/status',
  validate('params', incidentIdParamsSchema),
  validate('body', changeStatusSchema),
  blockActiveObserver(),
  incidentsController.changeStatus,
)

incidentsRouter.patch(
  '/:id/severity',
  validate('params', incidentIdParamsSchema),
  validate('body', changeSeveritySchema),
  blockActiveObserver(),
  incidentsController.changeSeverity,
)

incidentsRouter.delete(
  '/:id',
  validate('params', incidentIdParamsSchema),
  // Per the permission matrix: any member can create/read/comment, but
  // only a team ADMIN can archive an incident outright. "DELETE" is still
  // the HTTP verb (it's the right one semantically), but the service
  // behavior underneath is a soft archive, not a hard delete — see
  // incidentsService.archiveIncident.
  requireRole('ADMIN'),
  incidentsController.archive,
)

incidentsRouter.get(
  '/:id/events',
  validate('params', incidentIdParamsSchema),
  eventsController.list,
)

incidentsRouter.post(
  '/:id/events',
  validate('params', incidentIdParamsSchema),
  validate('body', createCommentSchema),
  blockActiveObserver(),
  eventsController.createComment,
)

incidentsRouter.get(
  '/:id/roles',
  validate('params', incidentIdParamsSchema),
  rolesController.list,
)

incidentsRouter.post(
  '/:id/roles/:role/claim',
  validate('params', roleClaimParamsSchema),
  rolesController.claim,
)

incidentsRouter.post(
  '/:id/roles/:role/release',
  validate('params', roleClaimParamsSchema),
  rolesController.release,
)

incidentsRouter.get(
  '/:id/stream',
  validate('params', incidentIdParamsSchema),
  streamController.stream,
)

incidentsRouter.get(
  '/:id/action-items',
  validate('params', incidentIdParamsSchema),
  actionItemsController.list,
)

incidentsRouter.post(
  '/:id/action-items',
  validate('params', incidentIdParamsSchema),
  validate('body', createActionItemSchema),
  blockActiveObserver(),
  actionItemsController.create,
)

incidentsRouter.post(
  '/:id/action-items/:actionItemId/complete',
  validate('params', actionItemIdParamsSchema),
  blockActiveObserver(),
  actionItemsController.complete,
)

incidentsRouter.post(
  '/:id/action-items/:actionItemId/reopen',
  validate('params', actionItemIdParamsSchema),
  blockActiveObserver(),
  actionItemsController.reopen,
)
