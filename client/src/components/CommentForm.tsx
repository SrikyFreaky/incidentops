import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { commentSchema } from '../schemas/comment'
import type { CommentFormValues } from '../schemas/comment'

interface CommentFormProps {
  onSubmit: (message: string) => void
  isSubmitting: boolean
  submitError: string | null
}

export function CommentForm({ onSubmit, isSubmitting, submitError }: CommentFormProps) {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CommentFormValues>({
    resolver: zodResolver(commentSchema),
    defaultValues: { message: '' },
  })

  function submit(values: CommentFormValues) {
    onSubmit(values.message)
    reset()
  }

  return (
    <form onSubmit={handleSubmit(submit)} noValidate aria-label="Post a timeline comment">
      <label htmlFor="comment-message">Add a comment</label>
      <textarea id="comment-message" {...register('message')} />
      {errors.message && <p role="alert">{errors.message.message}</p>}
      {submitError && <p role="alert">{submitError}</p>}
      <button type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Posting…' : 'Post comment'}
      </button>
    </form>
  )
}
