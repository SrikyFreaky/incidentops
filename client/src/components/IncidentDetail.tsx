import { useEffect, useRef, useState } from 'react'
import { CommentForm } from './CommentForm'
import { FollowUps } from './FollowUps'
import { RoleClaims } from './RoleClaims'
import { useCurrentUser } from '../hooks/useAuth'
import { useEventsList, usePostComment } from '../hooks/useEvents'
import { useIncidentStream } from '../hooks/useIncidentStream'
import { useRoleClaimsList } from '../hooks/useRoles'
import { severityPillClass, statusPillClass } from '../pillStyles'
import type { Incident, IncidentEvent, Severity } from '../types'

const SEVERITIES: Severity[] = ['low', 'medium', 'high', 'critical']

interface IncidentDetailProps {
  teamId: string
  incident: Incident
  isTeamAdmin: boolean
  onBack: () => void
  onSeverityChange: (severity: Severity) => void
  severityChangeError: string | null
}

function formatDuration(durationMs: number): string {
  const totalMinutes = Math.round(durationMs / 60_000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return `${minutes}m`
  return `${hours}h ${minutes}m`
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
    case 'severity_changed':
      return 'Severity changed'
    case 'follow_up_created':
      return 'Follow-up added'
    case 'follow_up_completed':
      return 'Follow-up completed'
    case 'follow_up_reopened':
      return 'Follow-up reopened'
  }
}

export function IncidentDetail({
  teamId,
  incident,
  isTeamAdmin,
  onBack,
  onSeverityChange,
  severityChangeError,
}: IncidentDetailProps) {
  useIncidentStream(teamId, incident.id)
  const { data, status } = useEventsList(teamId, incident.id)
  const postComment = usePostComment(teamId, incident.id)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const { data: currentUser } = useCurrentUser()
  const rolesQuery = useRoleClaimsList(teamId, incident.id)

  // Server-enforced already (an active observer gets a 403 from any of
  // these endpoints) — this just stops showing a control that's
  // guaranteed to fail, same reasoning as the Day 12 disabled-status-
  // button fix. A team admin bypasses this regardless of any per-
  // incident role they also hold, matching the server's own bypass.
  const isActiveObserver =
    !isTeamAdmin &&
    (rolesQuery.data?.items.some(
      (claim) => claim.role === 'observer' && claim.userId === currentUser?.id,
    ) ??
      false)

  // A fresh key per distinct submission attempt. Resubmitting the exact
  // same text after a failure (double-click, flaky network, clicking
  // "Post comment" again) reuses the same key, so the server replays the
  // original comment instead of creating a duplicate. Editing the text
  // before resubmitting counts as a new attempt and gets a new key.
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID())
  const [lastAttemptMessage, setLastAttemptMessage] = useState<string | null>(null)

  // Moves focus onto this view when it mounts — without it, focus is
  // dropped to the document body after "View timeline" swaps the whole
  // list out for this detail view, which is disorienting for keyboard
  // and screen reader users since nothing tells them where they landed.
  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  async function handleSubmit(message: string) {
    const key = message === lastAttemptMessage ? idempotencyKey : crypto.randomUUID()
    setIdempotencyKey(key)
    setLastAttemptMessage(message)
    await postComment.mutateAsync({ message, idempotencyKey: key })
    setIdempotencyKey(crypto.randomUUID())
    setLastAttemptMessage(null)
  }

  return (
    <section className="page">
      <button type="button" className="btn btn-secondary btn-sm detail-back" onClick={onBack}>
        Back to incidents
      </button>

      <div className="card card-pad detail-summary">
        <h2 ref={headingRef} tabIndex={-1}>
          {incident.title}
        </h2>
        <p className="detail-summary-meta">
          <span className={severityPillClass(incident.severity)}>{incident.severity}</span>
          {' — '}
          <span className={statusPillClass(incident.status)}>{incident.status}</span>
          {incident.resolvedAt && <> — resolved {new Date(incident.resolvedAt).toLocaleString()}</>}
          {incident.durationMs !== null && <> — open for {formatDuration(incident.durationMs)}</>}
        </p>
        {incident.description && <p className="list-row-desc">{incident.description}</p>}

        {isActiveObserver && (
          <p role="status" className="state-note">
            You're an active observer on this incident — read-only. Release the observer role to
            comment, change severity, or manage follow-ups.
          </p>
        )}

        <div className="detail-severity-controls">
          <span>Severity: {incident.severity} </span>
          {!isActiveObserver &&
            SEVERITIES.filter((severity) => severity !== incident.severity).map((severity) => (
              <button key={severity} type="button" className="btn btn-secondary btn-sm" onClick={() => onSeverityChange(severity)}>
                Mark {severity}
              </button>
            ))}
          {severityChangeError && (
            <p role="alert" className="field-error">
              {severityChangeError}
            </p>
          )}
        </div>
      </div>

      <div className="detail-grid">
        <div className="detail-rail">
          <RoleClaims teamId={teamId} incidentId={incident.id} isTeamAdmin={isTeamAdmin} />
          <FollowUps teamId={teamId} incidentId={incident.id} isReadOnly={isActiveObserver} />
        </div>

        <div className="detail-main">
          <h3>Timeline</h3>
          {status === 'pending' && (
            <p role="status" className="state-card">
              Loading timeline…
            </p>
          )}
          {status === 'error' && (
            <p role="alert" className="state-card">
              Couldn't load the timeline.
            </p>
          )}
          {status === 'success' && (
            <ul aria-label="Incident timeline" className="timeline">
              {data.items.map((event) => (
                <li key={event.id} className={`timeline-item${event.pending ? ' is-pending' : ''}`}>
                  <div className="timeline-item-header">
                    <span className="timeline-item-title">{eventLabel(event)}</span>
                    {event.pending ? (
                      <span role="status" className="timeline-item-time">
                        {' '}
                        — Posting…
                      </span>
                    ) : (
                      <span className="timeline-item-time"> — {new Date(event.createdAt).toLocaleString()}</span>
                    )}
                  </div>
                  {event.message && <p className="timeline-item-body">{event.message}</p>}
                </li>
              ))}
            </ul>
          )}

          {!isActiveObserver && (
            <CommentForm
              onSubmit={handleSubmit}
              isSubmitting={postComment.isPending}
              submitError={postComment.isError ? postComment.error.message : null}
            />
          )}
        </div>
      </div>
    </section>
  )
}
