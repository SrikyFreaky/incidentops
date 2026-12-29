import { z } from 'zod'

export const createTeamSchema = z.object({
  name: z.string().trim().min(2, 'Team name needs at least 2 characters').max(120),
})

export const teamIdParamsSchema = z.object({
  teamId: z.string().uuid('Invalid team id.'),
})

export const memberIdParamsSchema = teamIdParamsSchema.extend({
  userId: z.string().uuid('Invalid user id.'),
})

export const addTeamMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  role: z.enum(['ADMIN', 'MEMBER']).default('MEMBER'),
})

export const updateMemberRoleSchema = z.object({
  role: z.enum(['ADMIN', 'MEMBER']),
})
