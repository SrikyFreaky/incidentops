import { apiFetch } from './httpClient'
import type { IncidentRoleClaim, IncidentRoleName } from '../types'

export function fetchRoleClaims(teamId: string, incidentId: string): Promise<{ items: IncidentRoleClaim[] }> {
  return apiFetch<{ items: IncidentRoleClaim[] }>(`/api/v1/teams/${teamId}/incidents/${incidentId}/roles`)
}

export function claimRole(
  teamId: string,
  incidentId: string,
  role: IncidentRoleName,
): Promise<IncidentRoleClaim> {
  return apiFetch<IncidentRoleClaim>(
    `/api/v1/teams/${teamId}/incidents/${incidentId}/roles/${role}/claim`,
    { method: 'POST' },
  )
}

export function releaseRole(
  teamId: string,
  incidentId: string,
  role: IncidentRoleName,
): Promise<IncidentRoleClaim> {
  return apiFetch<IncidentRoleClaim>(
    `/api/v1/teams/${teamId}/incidents/${incidentId}/roles/${role}/release`,
    { method: 'POST' },
  )
}
