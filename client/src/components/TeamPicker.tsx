import { zodResolver } from '@hookform/resolvers/zod'
import { useForm } from 'react-hook-form'
import { useCreateTeam, useTeamsList } from '../hooks/useTeams'
import { createTeamSchema } from '../schemas/team'
import type { CreateTeamFormValues } from '../schemas/team'

interface TeamPickerProps {
  onSelect: (teamId: string) => void
}

export function TeamPicker({ onSelect }: TeamPickerProps) {
  const { data, status } = useTeamsList()
  const createTeam = useCreateTeam()
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CreateTeamFormValues>({
    resolver: zodResolver(createTeamSchema),
    defaultValues: { name: '' },
  })

  function submit(values: CreateTeamFormValues) {
    createTeam.mutate(values.name, {
      onSuccess: (team) => {
        reset()
        onSelect(team.id)
      },
    })
  }

  return (
    <div className="card card-pad card-hero section-spacing">
      <h2>Choose a team</h2>

      {status === 'pending' && (
        <p role="status" className="state-card">
          Loading teams…
        </p>
      )}
      {status === 'error' && (
        <p role="alert" className="state-card">
          Couldn't load teams.
        </p>
      )}
      {status === 'success' && data.items.length > 0 && (
        <ul aria-label="Your teams" className="list-card is-interactive">
          {data.items.map((team) => (
            <li key={team.id} className="list-row">
              <button type="button" className="btn btn-secondary btn-block" onClick={() => onSelect(team.id)}>
                {team.name} ({team.role.toLowerCase()})
              </button>
            </li>
          ))}
        </ul>
      )}
      {status === 'success' && data.items.length === 0 && (
        <p className="state-card">You're not on any teams yet.</p>
      )}

      <form className="form" onSubmit={handleSubmit(submit)} noValidate aria-label="Create a team">
        <div className="form-field">
          <label htmlFor="team-name">New team name</label>
          <input id="team-name" className="input" {...register('name')} />
          {errors.name && (
            <p role="alert" className="field-error">
              {errors.name.message}
            </p>
          )}
          {createTeam.isError && (
            <p role="alert" className="field-error">
              {createTeam.error.message}
            </p>
          )}
        </div>
        <button type="submit" className="btn btn-primary" disabled={createTeam.isPending}>
          {createTeam.isPending ? 'Creating…' : 'Create team'}
        </button>
      </form>
    </div>
  )
}
