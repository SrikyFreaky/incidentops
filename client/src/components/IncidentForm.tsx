import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { newIncidentSchema } from '../schemas/incident'
import type { NewIncidentFormValues } from '../schemas/incident'
import type { Severity } from '../types'

const SEVERITIES: Severity[] = ['low', 'medium', 'high', 'critical']

interface IncidentFormProps {
  onSubmit: (values: NewIncidentFormValues) => Promise<void>
  isSubmitting: boolean
  submitError: string | null
}

export function IncidentForm({ onSubmit, isSubmitting, submitError }: IncidentFormProps) {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<NewIncidentFormValues>({
    resolver: zodResolver(newIncidentSchema),
    defaultValues: { title: '', description: '', severity: 'medium' },
  })

  async function submit(values: NewIncidentFormValues) {
    try {
      await onSubmit(values)
      reset()
    } catch {
      // Leave the form filled in on failure (including after the
      // optimistic insert is rolled back) instead of discarding what the
      // user typed.
    }
  }

  return (
    <form className="form" onSubmit={handleSubmit(submit)} aria-label="Report a new incident" noValidate>
      <div className="form-field">
        <label htmlFor="incident-title">Title</label>
        <input
          id="incident-title"
          className="input"
          placeholder="Checkout API returning 500s"
          aria-invalid={errors.title ? 'true' : 'false'}
          {...register('title')}
        />
        {errors.title && (
          <p role="alert" className="field-error">
            {errors.title.message}
          </p>
        )}
      </div>

      <div className="form-field">
        <label htmlFor="incident-description">Description</label>
        <textarea
          id="incident-description"
          className="textarea"
          placeholder="What's happening, what's the impact"
          {...register('description')}
        />
        {errors.description && (
          <p role="alert" className="field-error">
            {errors.description.message}
          </p>
        )}
      </div>

      <div className="form-field">
        <label htmlFor="incident-severity">Severity</label>
        <select id="incident-severity" className="select" {...register('severity')}>
          {SEVERITIES.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
      </div>

      {submitError && (
        <p role="alert" className="field-error">
          {submitError}
        </p>
      )}

      <button type="submit" className="btn btn-primary" disabled={isSubmitting}>
        {isSubmitting ? 'Reporting…' : 'Report incident'}
      </button>
    </form>
  )
}
