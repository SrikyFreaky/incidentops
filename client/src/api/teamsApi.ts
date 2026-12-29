import { apiFetch } from './httpClient'

export interface Team {
  id: string
  name: string
  createdAt: string
  role: 'ADMIN' | 'MEMBER'
}

export function listTeams() {
  return apiFetch<{ items: Team[] }>('/api/v1/teams')
}

export function createTeam(name: string) {
  return apiFetch<Team>('/api/v1/teams', { method: 'POST', body: { name } })
}

export interface TeamMember {
  id: string
  email: string
  displayName: string
  role: 'ADMIN' | 'MEMBER'
}

export function listTeamMembers(teamId: string) {
  return apiFetch<{ items: TeamMember[] }>(`/api/v1/teams/${teamId}/members`)
}

export function addTeamMember(teamId: string, email: string, role: 'ADMIN' | 'MEMBER') {
  return apiFetch<TeamMember>(`/api/v1/teams/${teamId}/members`, {
    method: 'POST',
    body: { email, role },
  })
}

export function updateMemberRole(teamId: string, userId: string, role: 'ADMIN' | 'MEMBER') {
  return apiFetch<TeamMember>(`/api/v1/teams/${teamId}/members/${userId}`, {
    method: 'PATCH',
    body: { role },
  })
}

export function removeMember(teamId: string, userId: string) {
  return apiFetch<void>(`/api/v1/teams/${teamId}/members/${userId}`, { method: 'DELETE' })
}
