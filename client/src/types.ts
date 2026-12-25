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
}

export type NewIncidentInput = Pick<Incident, 'title' | 'description' | 'severity'>

export type IncidentEventType = 'created' | 'status_changed' | 'comment' | 'role_claimed' | 'role_released'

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
