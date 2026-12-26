export type Severity = 'low' | 'medium' | 'high' | 'critical'

export type IncidentStatus = 'open' | 'investigating' | 'resolved'

export interface Incident {
  id: string
  title: string
  description: string
  severity: Severity
  status: IncidentStatus
  createdAt: string
  resolvedAt: string | null
  durationMs: number | null
  // Only populated by the list endpoint (the only place that renders a
  // status-change control without already having fetched this
  // incident's own role claims) — true when the requesting user holds
  // an active OBSERVER claim here. The client still ANDs this with "not
  // a team admin" itself, since team-admin bypass is already known
  // client-side and doesn't need a round trip per incident.
  viewerIsActiveObserver?: boolean
}

export type NewIncidentInput = Pick<Incident, 'title' | 'description' | 'severity'>

export type IncidentEventType =
  | 'created'
  | 'status_changed'
  | 'comment'
  | 'role_claimed'
  | 'role_released'
  | 'severity_changed'
  | 'follow_up_created'
  | 'follow_up_completed'
  | 'follow_up_reopened'

export interface IncidentEvent {
  id: string
  type: IncidentEventType
  message: string
  actorId: string | null
  createdAt: string
}

export type IncidentRoleName = 'commander' | 'responder' | 'observer'

export interface IncidentRoleClaim {
  role: IncidentRoleName
  userId: string
  claimedAt: string
}

export interface ActionItem {
  id: string
  incidentId: string
  title: string
  ownerId: string | null
  dueDate: string | null
  completedAt: string | null
  createdById: string
  createdAt: string
  updatedAt: string
}
