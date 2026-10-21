import { z } from 'zod'

export const createCommentSchema = z.object({
  message: z.string().trim().min(1, 'Comment cannot be empty').max(2000),
  // Optional: a client-generated key so a retried request (e.g. a flaky
  // network) replays the original event instead of posting a duplicate.
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
})
