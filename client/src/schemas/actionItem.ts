import { z } from 'zod'

export const newActionItemSchema = z.object({
  title: z.string().trim().min(1, 'Title cannot be empty').max(200),
  dueDate: z.string().trim().optional(),
  ownerId: z.string().trim().optional(),
})
export type NewActionItemFormValues = z.infer<typeof newActionItemSchema>
