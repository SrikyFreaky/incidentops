import { useEffect, useRef, useState } from 'react'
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
  const headingRef = useRef<HTMLHeadingElement>(null)

  // A fresh key per pending submission — regenerated only after a
  // successful post, so a retried request (double-click, flaky network)
  // reuses the same key and the server replays the original comment
  // instead of creating a duplicate.
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID())

  // Moves focus onto this view when it mounts — without it, focus is
  // dropped to the document body after "View timeline" swaps the whole
  // list out for this detail view, which is disorienting for keyboard
  // and screen reader users since nothing tells them where they landed.
  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  async function handleSubmit(message: string) {
    await postComment.mutateAsync({ message, idempotencyKey })
    setIdempotencyKey(crypto.randomUUID())
  }

  return (
    <section>
      <button type="button" onClick={onBack}>
        Back to incidents
      </button>

      <h2 ref={headingRef} tabIndex={-1}>
        {incident.title}
      </h2>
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
