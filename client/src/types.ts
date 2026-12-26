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
  // Only populated by the list endpoint. Combine with "not a team
  // admin" before using it — see server/src/types.ts for why.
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
  // Client-only: set on a temporary entry shown while a comment post is
  // in flight. Never set by the server, so a plain `event.pending` check
  // is enough to tell a real event from an optimistic one.
  pending?: boolean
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
