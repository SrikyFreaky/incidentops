import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as eventsApi from '../api/eventsApi'

// Exported so useRoles.ts can invalidate just the timeline after a claim/
// release, without needing to invalidate (and re-fetch) the roles list
// too — that part is updated directly from the mutation's own response.
export function eventsQueryKey(teamId: string, incidentId: string) {
  return ['incidents', teamId, incidentId, 'events'] as const
}

export function useEventsList(teamId: string, incidentId: string) {
  return useQuery({
    queryKey: eventsQueryKey(teamId, incidentId),
    queryFn: () => eventsApi.fetchEvents(teamId, incidentId),
  })
}

// Plain refetch-on-success, not optimistic — that's Day 12's job once the
// UI polish pass happens. The idempotency key means a retried submit
// (e.g. a double-click) can't create a second comment either way.
export function usePostComment(teamId: string, incidentId: string) {
  const queryClient = useQueryClient()
  const queryKey = eventsQueryKey(teamId, incidentId)

  return useMutation({
    mutationFn: ({ message, idempotencyKey }: { message: string; idempotencyKey: string }) =>
      eventsApi.postComment(teamId, incidentId, message, idempotencyKey),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  })
}
