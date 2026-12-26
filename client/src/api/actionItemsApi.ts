import { apiFetch } from './httpClient'
import type { ActionItem } from '../types'

export interface NewActionItemInput {
  title: string
  ownerId?: string
  dueDate?: string
}

export function fetchActionItems(teamId: string, incidentId: string): Promise<{ items: ActionItem[] }> {
  return apiFetch<{ items: ActionItem[] }>(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`)
}

export function createActionItem(
  teamId: string,
  incidentId: string,
  input: NewActionItemInput,
): Promise<ActionItem> {
  return apiFetch<ActionItem>(`/api/v1/teams/${teamId}/incidents/${incidentId}/action-items`, {
    method: 'POST',
    body: input,
  })
}

export function completeActionItem(
  teamId: string,
  incidentId: string,
  actionItemId: string,
): Promise<ActionItem> {
  return apiFetch<ActionItem>(
    `/api/v1/teams/${teamId}/incidents/${incidentId}/action-items/${actionItemId}/complete`,
    { method: 'POST' },
  )
}

export function reopenActionItem(
  teamId: string,
  incidentId: string,
  actionItemId: string,
): Promise<ActionItem> {
  return apiFetch<ActionItem>(
    `/api/v1/teams/${teamId}/incidents/${incidentId}/action-items/${actionItemId}/reopen`,
    { method: 'POST' },
  )
}
