import { z } from 'zod'

export const createTeamSchema = z.object({
  name: z.string().trim().min(2, 'Team name needs at least 2 characters'),
})
export type CreateTeamFormValues = z.infer<typeof createTeamSchema>

export const addTeamMemberSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  role: z.enum(['ADMIN', 'MEMBER']),
})
export type AddTeamMemberFormValues = z.infer<typeof addTeamMemberSchema>
