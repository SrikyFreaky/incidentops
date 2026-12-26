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
    <div>
      <h3>Follow-ups</h3>

      {itemsQuery.status === 'pending' && <p role="status">Loading follow-ups…</p>}
      {itemsQuery.status === 'error' && <p role="alert">Couldn't load follow-ups.</p>}
      {itemsQuery.status === 'success' && (
        <>
          {itemsQuery.data.items.length === 0 ? (
            <p>No follow-ups yet.</p>
          ) : (
            <ul aria-label="Follow-up actions">
              {itemsQuery.data.items.map((item) => {
                const isRowPending = pendingId === item.id
                return (
                  <li key={item.id}>
                    {item.title}
                    {ownerLabel(item.ownerId) && <> — owner {ownerLabel(item.ownerId)}</>}
                    {item.dueDate && <> — due {new Date(item.dueDate).toLocaleDateString()}</>}
                    {' — '}
                    {item.completedAt ? 'done' : 'open'}
                    {!isReadOnly &&
                      (item.completedAt ? (
                        <button type="button" onClick={() => handleReopen(item.id)} disabled={isRowPending}>
                          {isRowPending ? 'Reopening…' : 'Reopen'}
                        </button>
                      ) : (
                        <button type="button" onClick={() => handleComplete(item.id)} disabled={isRowPending}>
                          {isRowPending ? 'Completing…' : 'Complete'}
                        </button>
                      ))}
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}

      {!isReadOnly && (
        <form onSubmit={handleSubmit(submit)} noValidate aria-label="Add a follow-up">
          <label htmlFor="action-item-title">Follow-up title</label>
          <input id="action-item-title" type="text" {...register('title')} />
          {errors.title && <p role="alert">{errors.title.message}</p>}

          <label htmlFor="action-item-due-date">Due date (optional)</label>
          <input id="action-item-due-date" type="date" {...register('dueDate')} />

          <label htmlFor="action-item-owner">Owner (optional)</label>
          {membersQuery.status === 'pending' && <p role="status">Loading teammates…</p>}
          {membersQuery.status === 'error' && <p role="alert">Couldn't load teammates.</p>}
          {membersQuery.status === 'success' && (
            <select id="action-item-owner" {...register('ownerId')} defaultValue="">
              <option value="">No owner</option>
              {membersQuery.data.items.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.displayName}
                </option>
              ))}
            </select>
          )}

          {createItem.isError && <p role="alert">{createItem.error.message}</p>}

          <button type="submit" disabled={createItem.isPending}>
            {createItem.isPending ? 'Adding…' : 'Add follow-up'}
          </button>
        </form>
      )}
    </div>
  )
}
