import { z } from 'zod'

export const commentSchema = z.object({
  message: z.string().trim().min(1, 'Comment cannot be empty').max(2000),
})
export type CommentFormValues = z.infer<typeof commentSchema>
