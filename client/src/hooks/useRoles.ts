import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as rolesApi from '../api/rolesApi'
import type { IncidentRoleName } from '../types'

function rolesQueryKey(teamId: string, incidentId: string) {
  return ['incidents', teamId, incidentId, 'roles'] as const
}

export function useRoleClaimsList(teamId: string, incidentId: string) {
  return useQuery({
    queryKey: rolesQueryKey(teamId, incidentId),
    queryFn: () => rolesApi.fetchRoleClaims(teamId, incidentId),
  })
}

// Claiming/releasing a role also writes a timeline event server-side, so
// both mutations invalidate the shared `['incidents', teamId, incidentId]`
// prefix (matching both the roles query and the events query) rather than
// just their own roles key — otherwise the timeline silently goes stale
// after a claim/release until something else happens to refetch it.
function incidentPrefixKey(teamId: string, incidentId: string) {
  return ['incidents', teamId, incidentId] as const
}

export function useClaimRole(teamId: string, incidentId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (role: IncidentRoleName) => rolesApi.claimRole(teamId, incidentId, role),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: incidentPrefixKey(teamId, incidentId) }),
  })
}

export function useReleaseRole(teamId: string, incidentId: string) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (role: IncidentRoleName) => rolesApi.releaseRole(teamId, incidentId, role),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: incidentPrefixKey(teamId, incidentId) }),
  })
}
