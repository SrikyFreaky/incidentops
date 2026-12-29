import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { commentSchema } from '../schemas/comment'
import type { CommentFormValues } from '../schemas/comment'

interface CommentFormProps {
  onSubmit: (message: string) => Promise<void>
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

  async function submit(values: CommentFormValues) {
    try {
      await onSubmit(values.message)
      reset()
    } catch {
      // Leave the typed message in place — clearing it here would lose
      // what the user wrote on a failed post, forcing them to retype it.
    }
  }

  return (
    <form className="form form-compact" onSubmit={handleSubmit(submit)} noValidate aria-label="Post a timeline comment">
      <div className="form-field">
        <label htmlFor="comment-message">Add a comment</label>
        <textarea id="comment-message" className="textarea" {...register('message')} />
        {errors.message && (
          <p role="alert" className="field-error">
            {errors.message.message}
          </p>
        )}
      </div>
      {submitError && (
        <p role="alert" className="field-error">
          {submitError}
        </p>
      )}
      <button type="submit" className="btn btn-primary btn-sm" disabled={isSubmitting}>
        {isSubmitting ? 'Posting…' : 'Post comment'}
      </button>
    </form>
  )
}
