import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import {
  useActionItemsList,
  useCompleteActionItem,
  useCreateActionItem,
  useReopenActionItem,
} from '../hooks/useActionItems'
import { useTeamMembersList } from '../hooks/useTeams'
import { newActionItemSchema } from '../schemas/actionItem'
import type { NewActionItemFormValues } from '../schemas/actionItem'

interface FollowUpsProps {
  teamId: string
  incidentId: string
  isReadOnly: boolean
}

export function FollowUps({ teamId, incidentId, isReadOnly }: FollowUpsProps) {
  const itemsQuery = useActionItemsList(teamId, incidentId)
  const createItem = useCreateActionItem(teamId, incidentId)
  const completeItem = useCompleteActionItem(teamId, incidentId)
  const reopenItem = useReopenActionItem(teamId, incidentId)
  const membersQuery = useTeamMembersList(teamId)

  function ownerLabel(ownerId: string | null): string | null {
    if (!ownerId) return null
    const member = membersQuery.data?.items.find((m) => m.id === ownerId)
    return member ? member.displayName : 'Unknown owner'
  }

  // As with RoleClaims, tracks only the one row currently being
  // completed/reopened so a click on one item doesn't visibly disable
  // every other row's button too.
  const [pendingId, setPendingId] = useState<string | null>(null)

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<NewActionItemFormValues>({
    resolver: zodResolver(newActionItemSchema),
    defaultValues: { title: '', dueDate: '', ownerId: '' },
  })

  async function submit(values: NewActionItemFormValues) {
    try {
      await createItem.mutateAsync({
        title: values.title,
        dueDate: values.dueDate ? values.dueDate : undefined,
        ownerId: values.ownerId ? values.ownerId : undefined,
      })
      reset()
    } catch {
      // Leave the typed title/due date in place on failure, same reasoning
      // as CommentForm — don't make the user retype it.
    }
  }

  function handleComplete(id: string) {
    setPendingId(id)
    completeItem.mutate(id, { onSettled: () => setPendingId(null) })
  }

  function handleReopen(id: string) {
    setPendingId(id)
    reopenItem.mutate(id, { onSettled: () => setPendingId(null) })
  }

  return (
    <div className="card card-pad section-spacing">
      <h3>Follow-ups</h3>

      {itemsQuery.status === 'pending' && (
        <p role="status" className="state-card">
          Loading follow-ups…
        </p>
      )}
      {itemsQuery.status === 'error' && (
        <p role="alert" className="state-card">
          Couldn't load follow-ups.
        </p>
      )}
      {itemsQuery.status === 'success' && (
        <>
          {itemsQuery.data.items.length === 0 ? (
            <p className="field-helper">No follow-ups yet.</p>
          ) : (
            <ul aria-label="Follow-up actions" className="section-spacing">
              {itemsQuery.data.items.map((item) => {
                const isRowPending = pendingId === item.id
                return (
                  <li key={item.id} className={`mini-row${item.completedAt ? ' is-done' : ''}`}>
                    <span className="mini-row-label mini-row-title">
                      {item.title}
                      {ownerLabel(item.ownerId) && <> — owner {ownerLabel(item.ownerId)}</>}
                      {item.dueDate && <> — due {new Date(item.dueDate).toLocaleDateString()}</>}
                      {' — '}
                      <span className={item.completedAt ? 'pill pill-success' : 'pill pill-neutral'}>
                        {item.completedAt ? 'done' : 'open'}
                      </span>
                    </span>
                    {!isReadOnly && (
                      <span className="mini-row-actions">
                        {item.completedAt ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleReopen(item.id)}
                            disabled={isRowPending}
                          >
                            {isRowPending ? 'Reopening…' : 'Reopen'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => handleComplete(item.id)}
                            disabled={isRowPending}
                          >
                            {isRowPending ? 'Completing…' : 'Complete'}
                          </button>
                        )}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}

      {!isReadOnly && (
        <form className="form form-compact" onSubmit={handleSubmit(submit)} noValidate aria-label="Add a follow-up">
          <div className="form-field">
            <label htmlFor="action-item-title">Follow-up title</label>
            <input id="action-item-title" type="text" className="input" {...register('title')} />
            {errors.title && (
              <p role="alert" className="field-error">
                {errors.title.message}
              </p>
            )}
          </div>

          <div className="form-field">
            <label htmlFor="action-item-due-date">Due date (optional)</label>
            <input id="action-item-due-date" type="date" className="input" {...register('dueDate')} />
          </div>

          <div className="form-field">
            <label htmlFor="action-item-owner">Owner (optional)</label>
            {membersQuery.status === 'pending' && (
              <p role="status" className="field-helper">
                Loading teammates…
              </p>
            )}
            {membersQuery.status === 'error' && (
              <p role="alert" className="field-error">
                Couldn't load teammates.
              </p>
            )}
            {membersQuery.status === 'success' && (
              <select id="action-item-owner" className="select" {...register('ownerId')} defaultValue="">
                <option value="">No owner</option>
                {membersQuery.data.items.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.displayName}
                  </option>
                ))}
              </select>
            )}
          </div>

          {createItem.isError && (
            <p role="alert" className="field-error">
              {createItem.error.message}
            </p>
          )}

          <button type="submit" className="btn btn-primary btn-sm" disabled={createItem.isPending}>
            {createItem.isPending ? 'Adding…' : 'Add follow-up'}
          </button>
        </form>
      )}
    </div>
  )
}
