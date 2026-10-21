import { apiFetch } from './httpClient'
import type { IncidentEvent } from '../types'

export function fetchEvents(teamId: string, incidentId: string): Promise<{ items: IncidentEvent[] }> {
  return apiFetch<{ items: IncidentEvent[] }>(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`)
}

export function postComment(
  teamId: string,
  incidentId: string,
  message: string,
  idempotencyKey: string,
): Promise<IncidentEvent> {
  return apiFetch<IncidentEvent>(`/api/v1/teams/${teamId}/incidents/${incidentId}/events`, {
    method: 'POST',
    body: { message, idempotencyKey },
  })
}
