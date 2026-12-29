import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as teamsApi from '../api/teamsApi'

export const teamsQueryKey = ['teams'] as const

export function useTeamsList() {
  return useQuery({
    queryKey: teamsQueryKey,
    queryFn: teamsApi.listTeams,
  })
}

export function useCreateTeam() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: teamsApi.createTeam,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: teamsQueryKey }),
  })
}

function teamMembersQueryKey(teamId: string) {
  return ['teams', teamId, 'members'] as const
}

export function useTeamMembersList(teamId: string) {
  return useQuery({
    queryKey: teamMembersQueryKey(teamId),
    queryFn: () => teamsApi.listTeamMembers(teamId),
  })
}

export function useAddTeamMember(teamId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ email, role }: { email: string; role: 'ADMIN' | 'MEMBER' }) =>
      teamsApi.addTeamMember(teamId, email, role),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: teamMembersQueryKey(teamId) }),
  })
}

export function useUpdateMemberRole(teamId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: 'ADMIN' | 'MEMBER' }) =>
      teamsApi.updateMemberRole(teamId, userId, role),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: teamMembersQueryKey(teamId) })
      // Also invalidates the teams list — if you just demoted yourself,
      // `isTeamAdmin` is derived from that query, and without this it
      // stays stale (showing admin-only controls you can no longer
      // actually use) until something else happens to refetch it.
      queryClient.invalidateQueries({ queryKey: teamsQueryKey })
    },
  })
}

export function useRemoveMember(teamId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (userId: string) => teamsApi.removeMember(teamId, userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: teamMembersQueryKey(teamId) })
      // Same reasoning as useUpdateMemberRole — covers self-removal.
      queryClient.invalidateQueries({ queryKey: teamsQueryKey })
    },
  })
}
