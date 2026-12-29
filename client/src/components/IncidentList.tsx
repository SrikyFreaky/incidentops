import type { Incident, IncidentStatus } from '../types'
import { isTransitionAllowed } from '../incidentRules'
import { severityPillClass, statusPillClass } from '../pillStyles'

const NEXT_STATUSES: IncidentStatus[] = ['open', 'investigating', 'resolved']

interface IncidentListProps {
  incidents: Incident[]
  isTeamAdmin: boolean
  onStatusChange: (id: string, status: IncidentStatus) => void
  onArchive: (id: string) => void
  onView: (id: string) => void
  emptyMessage?: string
}

export function IncidentList({
  incidents,
  isTeamAdmin,
  onStatusChange,
  onArchive,
  onView,
  emptyMessage = 'No incidents reported. Things are quiet.',
}: IncidentListProps) {
  if (incidents.length === 0) {
    return (
      <p role="status" className="state-card">
        {emptyMessage}
      </p>
    )
  }

  return (
    <ul aria-label="Incidents" className="list-card">
      {incidents.map((incident) => {
        // Same reasoning as the detail view: an active observer gets a
        // guaranteed 403 from the status-change endpoint, so the button
        // shouldn't be offered here either, same as it's hidden in
        // IncidentDetail for comment/severity/follow-up controls. A
        // team admin bypasses this regardless of any role they hold.
        const isActiveObserver = !isTeamAdmin && (incident.viewerIsActiveObserver ?? false)

        return (
          <li key={incident.id} className="list-row">
            <div className="list-row-main">
              <span className="list-row-title">{incident.title}</span>
              {' — '}
              <span className={severityPillClass(incident.severity)}>{incident.severity}</span>
              {' — '}
              <span className={statusPillClass(incident.status)}>{incident.status}</span>
            </div>
            {incident.description && <p className="list-row-desc">{incident.description}</p>}
            {isActiveObserver && (
              <p role="status" className="state-note">
                You're an active observer here — read-only, status unchanged.
              </p>
            )}
            <div className="list-row-actions">
              {!isActiveObserver &&
                NEXT_STATUSES.filter(
                  (status) => status !== incident.status && isTransitionAllowed(incident.status, status),
                ).map((status) => (
                  <button
                    key={status}
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onStatusChange(incident.id, status)}
                  >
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
                <span className="list-row-meta">Resolved — no further status changes.</span>
              )}
              {isTeamAdmin && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => onArchive(incident.id)}>
                  Archive
                </button>
              )}
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onView(incident.id)}>
                View timeline
              </button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
