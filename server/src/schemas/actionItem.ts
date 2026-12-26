import { z } from 'zod'

export const createActionItemSchema = z.object({
  title: z.string().trim().min(1, 'Title cannot be empty').max(200),
  ownerId: z.string().uuid('Invalid owner id.').optional(),
  dueDate: z.coerce.date({ error: 'Invalid due date.' }).optional(),
})

export const actionItemIdParamsSchema = z.object({
  teamId: z.string().uuid('Invalid team id.'),
  id: z.string().uuid('Invalid incident id.'),
  actionItemId: z.string().uuid('Invalid follow-up id.'),
})
