import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as rolesApi from '../api/rolesApi'
import { eventsQueryKey } from './useEvents'
import type { IncidentRoleClaim, IncidentRoleName } from '../types'

function rolesQueryKey(teamId: string, incidentId: string) {
  return ['incidents', teamId, incidentId, 'roles'] as const
}

export function useRoleClaimsList(teamId: string, incidentId: string) {
  return useQuery({
    queryKey: rolesQueryKey(teamId, incidentId),
    queryFn: () => rolesApi.fetchRoleClaims(teamId, incidentId),
  })
}

// Claiming/releasing also writes a timeline event server-side, but the
// response from claim/release already contains everything needed to
// update the *roles* list directly — no need to invalidate-and-refetch
// that part, only the timeline, which the response doesn't carry.
// Skips a full extra round-trip compared to invalidating both.
export function useClaimRole(teamId: string, incidentId: string) {
  const queryClient = useQueryClient()
  const rolesKey = rolesQueryKey(teamId, incidentId)

  return useMutation({
    mutationFn: (role: IncidentRoleName) => rolesApi.claimRole(teamId, incidentId, role),
    onSuccess: (claim) => {
      queryClient.setQueryData<{ items: IncidentRoleClaim[] }>(rolesKey, (current) => ({
        items: [...(current?.items.filter((c) => c.role !== claim.role) ?? []), claim],
      }))
      queryClient.invalidateQueries({ queryKey: eventsQueryKey(teamId, incidentId) })
    },
  })
}

export function useReleaseRole(teamId: string, incidentId: string) {
  const queryClient = useQueryClient()
  const rolesKey = rolesQueryKey(teamId, incidentId)

  return useMutation({
    mutationFn: (role: IncidentRoleName) => rolesApi.releaseRole(teamId, incidentId, role),
    onSuccess: (claim) => {
      queryClient.setQueryData<{ items: IncidentRoleClaim[] }>(rolesKey, (current) => ({
        items: current?.items.filter((c) => c.role !== claim.role) ?? [],
      }))
      queryClient.invalidateQueries({ queryKey: eventsQueryKey(teamId, incidentId) })
    },
  })
}
