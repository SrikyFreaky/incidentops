import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as eventsApi from '../api/eventsApi'
import type { IncidentEvent } from '../types'

// Exported so useRoles.ts can invalidate just the timeline after a claim/
// release, without needing to invalidate (and re-fetch) the roles list
// too — that part is updated directly from the mutation's own response.
export function eventsQueryKey(teamId: string, incidentId: string) {
  return ['incidents', teamId, incidentId, 'events'] as const
}

// One attempt's optimistic entry always gets the same id (derived from
// its idempotency key), so re-setting it (a retry) replaces rather than
// duplicates it, and onSuccess/onError can find it later without having
// to search by content.
function tempEventId(idempotencyKey: string) {
  return `temp-${idempotencyKey}`
}

export function useEventsList(teamId: string, incidentId: string) {
  return useQuery({
    queryKey: eventsQueryKey(teamId, incidentId),
    queryFn: () => eventsApi.fetchEvents(teamId, incidentId),
  })
}

interface PostCommentVars {
  message: string
  idempotencyKey: string
}

interface PostCommentContext {
  previous: { items: IncidentEvent[] } | undefined
}

export function usePostComment(teamId: string, incidentId: string) {
  const queryClient = useQueryClient()
  const queryKey = eventsQueryKey(teamId, incidentId)

  return useMutation<IncidentEvent, Error, PostCommentVars, PostCommentContext>({
    mutationFn: ({ message, idempotencyKey }) =>
      eventsApi.postComment(teamId, incidentId, message, idempotencyKey),

    // Shows the comment immediately as a pending entry. Cancel any
    // in-flight refetch first so it can't land after and overwrite this
    // with stale data that doesn't have the pending entry yet.
    async onMutate({ message, idempotencyKey }) {
      await queryClient.cancelQueries({ queryKey })
      const previous = queryClient.getQueryData<{ items: IncidentEvent[] }>(queryKey)
      const tempEvent: IncidentEvent = {
        id: tempEventId(idempotencyKey),
        type: 'comment',
        message,
        actorId: null,
        createdAt: new Date().toISOString(),
        pending: true,
      }
      queryClient.setQueryData<{ items: IncidentEvent[] }>(queryKey, (old) => {
        const items = (old?.items ?? []).filter((event) => event.id !== tempEvent.id)
        return { items: [...items, tempEvent] }
      })
      return { previous }
    },

    // Rolls the pending entry back out. The typed text itself survives
    // this because CommentForm only clears the textarea after onSubmit
    // resolves — it never gets that far on failure.
    onError(_error, _vars, context) {
      if (context) {
        queryClient.setQueryData(queryKey, context.previous)
      }
    },

    // Replaces the pending entry with the real event, exactly once. If
    // an SSE-triggered refetch already landed the real event first (same
    // server id), just drop the now-redundant pending entry instead of
    // adding a second copy.
    onSuccess(confirmed, { idempotencyKey }) {
      queryClient.setQueryData<{ items: IncidentEvent[] }>(queryKey, (old) => {
        const items = old?.items ?? []
        const withoutTemp = items.filter((event) => event.id !== tempEventId(idempotencyKey))
        const alreadyPresent = withoutTemp.some((event) => event.id === confirmed.id)
        return { items: alreadyPresent ? withoutTemp : [...withoutTemp, confirmed] }
      })
    },
  })
}
