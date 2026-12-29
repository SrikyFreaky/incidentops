import { zodResolver } from '@hookform/resolvers/zod'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import {
  useAddTeamMember,
  useRemoveMember,
  useTeamMembersList,
  useUpdateMemberRole,
} from '../hooks/useTeams'
import { addTeamMemberSchema } from '../schemas/team'
import type { AddTeamMemberFormValues } from '../schemas/team'

interface TeamMembersProps {
  teamId: string
  currentUserId: string
  onBack: () => void
}

export function TeamMembers({ teamId, currentUserId, onBack }: TeamMembersProps) {
  const membersQuery = useTeamMembersList(teamId)
  const addMember = useAddTeamMember(teamId)
  const updateRole = useUpdateMemberRole(teamId)
  const removeMember = useRemoveMember(teamId)

  // Tracks only the one row currently being changed, same reasoning as
  // RoleClaims/FollowUps — otherwise every row's controls disable at once.
  const [pendingUserId, setPendingUserId] = useState<string | null>(null)

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<AddTeamMemberFormValues>({
    resolver: zodResolver(addTeamMemberSchema),
    defaultValues: { email: '', role: 'MEMBER' },
  })

  async function submit(values: AddTeamMemberFormValues) {
    try {
      await addMember.mutateAsync(values)
      reset()
    } catch {
      // Leave the typed email in place on failure, same reasoning as the
      // other forms in this app.
    }
  }

  function handleRoleChange(userId: string, role: 'ADMIN' | 'MEMBER') {
    setPendingUserId(userId)
    updateRole.mutate({ userId, role }, { onSettled: () => setPendingUserId(null) })
  }

  function handleRemove(userId: string) {
    setPendingUserId(userId)
    removeMember.mutate(userId, { onSettled: () => setPendingUserId(null) })
  }

  return (
    <main className="page">
      <button type="button" className="btn btn-secondary btn-sm detail-back" onClick={onBack}>
        Back to incidents
      </button>

      <div className="page-header">
        <h1>Team members</h1>
      </div>

      <section className="card card-pad section-spacing">
        <h2>Add a member</h2>
        <form className="form" onSubmit={handleSubmit(submit)} noValidate aria-label="Add a team member">
          <div className="form-field">
            <label htmlFor="member-email">Email</label>
            <input
              id="member-email"
              type="email"
              className="input"
              placeholder="teammate@example.com"
              {...register('email')}
            />
            {errors.email && (
              <p role="alert" className="field-error">
                {errors.email.message}
              </p>
            )}
          </div>

          <div className="form-field">
            <label htmlFor="member-role">Role</label>
            <select id="member-role" className="select" {...register('role')}>
              <option value="MEMBER">Member</option>
              <option value="ADMIN">Admin</option>
            </select>
          </div>

          {addMember.isError && (
            <p role="alert" className="field-error">
              {addMember.error.message}
            </p>
          )}

          <button type="submit" className="btn btn-primary" disabled={addMember.isPending}>
            {addMember.isPending ? 'Adding…' : 'Add member'}
          </button>
          <p className="field-helper">
            They need to already have an IncidentOps account — there's no invite email yet.
          </p>
        </form>
      </section>

      <section className="section-spacing">
        <h2>Members</h2>
        {membersQuery.status === 'pending' && (
          <p role="status" className="state-card">
            Loading members…
          </p>
        )}
        {membersQuery.status === 'error' && (
          <p role="alert" className="state-card">
            Couldn't load members.
          </p>
        )}
        {membersQuery.status === 'success' && (
          <>
            {(updateRole.isError || removeMember.isError) && (
              <p role="alert" className="field-error">
                {(updateRole.error ?? removeMember.error)?.message}
              </p>
            )}
            <ul aria-label="Team members" className="list-card">
              {membersQuery.data.items.map((member) => {
                const isRowPending = pendingUserId === member.id
                const isSelf = member.id === currentUserId
                return (
                  <li key={member.id} className="list-row">
                    <div className="list-row-main">
                      <span className="list-row-title">{member.displayName}</span>
                      <span className="list-row-meta">{member.email}</span>
                      {isSelf && <span className="pill pill-neutral">you</span>}
                    </div>
                    <div className="list-row-actions">
                      <label className="field-helper">
                        Role{' '}
                        <select
                          className="select"
                          value={member.role}
                          disabled={isRowPending}
                          onChange={(event) =>
                            handleRoleChange(member.id, event.target.value as 'ADMIN' | 'MEMBER')
                          }
                        >
                          <option value="MEMBER">Member</option>
                          <option value="ADMIN">Admin</option>
                        </select>
                      </label>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={isRowPending}
                        onClick={() => handleRemove(member.id)}
                      >
                        {isRowPending ? 'Removing…' : 'Remove'}
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </section>
    </main>
  )
}
