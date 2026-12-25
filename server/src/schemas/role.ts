import { z } from 'zod'

export const incidentRoleNameSchema = z.enum(['commander', 'responder', 'observer'])

export const roleClaimParamsSchema = z.object({
  teamId: z.string().uuid('Invalid team id.'),
  id: z.string().uuid('Invalid incident id.'),
  role: incidentRoleNameSchema,
})
