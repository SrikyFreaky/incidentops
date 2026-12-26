import type { Incident, IncidentStatus } from '../types'
import { isTransitionAllowed } from '../incidentRules'

const NEXT_STATUSES: IncidentStatus[] = ['open', 'investigating', 'resolved']

interface IncidentListProps {
  incidents: Incident[]
  isTeamAdmin: boolean
  onStatusChange: (id: string, status: IncidentStatus) => void
  onRemove: (id: string) => void
  onView: (id: string) => void
  emptyMessage?: string
}

export function IncidentList({
  incidents,
  isTeamAdmin,
  onStatusChange,
  onRemove,
  onView,
  emptyMessage = 'No incidents reported. Things are quiet.',
}: IncidentListProps) {
  if (incidents.length === 0) {
    return <p role="status">{emptyMessage}</p>
  }

  return (
    <ul aria-label="Incidents">
      {incidents.map((incident) => {
        // Same reasoning as the detail view: an active observer gets a
        // guaranteed 403 from the status-change endpoint, so the button
        // shouldn't be offered here either, same as it's hidden in
        // IncidentDetail for comment/severity/follow-up controls. A
        // team admin bypasses this regardless of any role they hold.
        const isActiveObserver = !isTeamAdmin && (incident.viewerIsActiveObserver ?? false)

        return (
          <li key={incident.id}>
            <div>
              <strong>{incident.title}</strong> — {incident.severity} — {incident.status}
            </div>
            {incident.description && <p>{incident.description}</p>}
            {isActiveObserver && (
              <p role="status">
                You're an active observer here — read-only, status unchanged.
              </p>
            )}
            <div>
              {!isActiveObserver &&
                NEXT_STATUSES.filter(
                  (status) => status !== incident.status && isTransitionAllowed(incident.status, status),
                ).map((status) => (
                  <button key={status} type="button" onClick={() => onStatusChange(incident.id, status)}>
                    Mark {status}
                  </button>
                ))}
              {/* resolved is terminal — no legal transitions out of it, so
                  no status buttons render at all rather than showing ones
                  that can never be clicked (a disabled button's `title`
                  isn't reliably exposed to screen readers or reachable via
                  keyboard, so removing it is more accessible than
                  explaining it). */}
              {!isActiveObserver && incident.status === 'resolved' && (
                <span>Resolved — no further status changes.</span>
              )}
              <button type="button" onClick={() => onRemove(incident.id)}>
                Remove
              </button>
              <button type="button" onClick={() => onView(incident.id)}>
                View timeline
              </button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
