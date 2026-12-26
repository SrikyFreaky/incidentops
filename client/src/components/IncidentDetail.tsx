import { useState } from 'react'
import { CommentForm } from './CommentForm'
import { RoleClaims } from './RoleClaims'
import { useEventsList, usePostComment } from '../hooks/useEvents'
import { useIncidentStream } from '../hooks/useIncidentStream'
import type { Incident, IncidentEvent } from '../types'

interface IncidentDetailProps {
  teamId: string
  incident: Incident
  isTeamAdmin: boolean
  onBack: () => void
}

function eventLabel(event: IncidentEvent): string {
  switch (event.type) {
    case 'created':
      return 'Reported'
    case 'status_changed':
      return 'Status changed'
    case 'comment':
      return 'Comment'
    case 'role_claimed':
      return 'Role claimed'
    case 'role_released':
      return 'Role released'
  }
}

export function IncidentDetail({ teamId, incident, isTeamAdmin, onBack }: IncidentDetailProps) {
  useIncidentStream(teamId, incident.id)
  const { data, status } = useEventsList(teamId, incident.id)
  const postComment = usePostComment(teamId, incident.id)

  // A fresh key per pending submission — regenerated only after a
  // successful post, so a retried request (double-click, flaky network)
  // reuses the same key and the server replays the original comment
  // instead of creating a duplicate.
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID())

  function handleSubmit(message: string) {
    postComment.mutate(
      { message, idempotencyKey },
      { onSuccess: () => setIdempotencyKey(crypto.randomUUID()) },
    )
  }

  return (
    <section>
      <button type="button" onClick={onBack}>
        Back to incidents
      </button>

      <h2>{incident.title}</h2>
      <p>
        {incident.severity} — {incident.status}
        {incident.resolvedAt && <> — resolved {new Date(incident.resolvedAt).toLocaleString()}</>}
      </p>
      {incident.description && <p>{incident.description}</p>}

      <RoleClaims teamId={teamId} incidentId={incident.id} isTeamAdmin={isTeamAdmin} />

      <h3>Timeline</h3>
      {status === 'pending' && <p role="status">Loading timeline…</p>}
      {status === 'error' && <p role="alert">Couldn't load the timeline.</p>}
      {status === 'success' && (
        <ul aria-label="Incident timeline">
          {data.items.map((event) => (
            <li key={event.id}>
              <strong>{eventLabel(event)}</strong> — {new Date(event.createdAt).toLocaleString()}
              {event.message && <p>{event.message}</p>}
            </li>
          ))}
        </ul>
      )}

      <CommentForm
        onSubmit={handleSubmit}
        isSubmitting={postComment.isPending}
        submitError={postComment.isError ? postComment.error.message : null}
      />
    </section>
  )
}
