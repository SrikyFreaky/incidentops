import { apiFetch } from './httpClient'
import type { Incident, IncidentStatus, NewIncidentInput, Severity } from '../types'

export interface ListIncidentsResult {
  items: Incident[]
  nextCursor: string | null
}

export interface IncidentFilters {
  status: IncidentStatus | 'all'
  severity: Severity | 'all'
}

export function fetchIncidents(
  teamId: string,
  filters: IncidentFilters,
  cursor?: string,
): Promise<ListIncidentsResult> {
  const params = new URLSearchParams()
  if (filters.status !== 'all') {
    params.set('status', filters.status)
  }
  if (filters.severity !== 'all') {
    params.set('severity', filters.severity)
  }
  if (cursor) {
    params.set('cursor', cursor)
  }
  const query = params.toString()
  return apiFetch<ListIncidentsResult>(
    `/api/v1/teams/${teamId}/incidents${query ? `?${query}` : ''}`,
  )
}

export function createIncident(teamId: string, input: NewIncidentInput): Promise<Incident> {
  return apiFetch<Incident>(`/api/v1/teams/${teamId}/incidents`, { method: 'POST', body: input })
}

export function updateIncidentStatus(
  teamId: string,
  id: string,
  status: IncidentStatus,
): Promise<Incident> {
  return apiFetch<Incident>(`/api/v1/teams/${teamId}/incidents/${id}/status`, {
    method: 'PATCH',
    body: { status },
  })
}

export function updateIncidentSeverity(
  teamId: string,
  id: string,
  severity: Severity,
): Promise<Incident> {
  return apiFetch<Incident>(`/api/v1/teams/${teamId}/incidents/${id}/severity`, {
    method: 'PATCH',
    body: { severity },
  })
}

// Soft-delete server-side (sets deletedAt/deletedById, keeps the row and
// its history) — "archive," not "remove," even though the HTTP verb is
// still DELETE.
export function archiveIncident(teamId: string, id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/teams/${teamId}/incidents/${id}`, { method: 'DELETE' })
}
