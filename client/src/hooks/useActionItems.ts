import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import * as actionItemsApi from '../api/actionItemsApi'
import { eventsQueryKey } from './useEvents'
import type { ActionItem } from '../types'
import type { NewActionItemInput } from '../api/actionItemsApi'

function actionItemsQueryKey(teamId: string, incidentId: string) {
  return ['incidents', teamId, incidentId, 'action-items'] as const
}

export function useActionItemsList(teamId: string, incidentId: string) {
  return useQuery({
    queryKey: actionItemsQueryKey(teamId, incidentId),
    queryFn: () => actionItemsApi.fetchActionItems(teamId, incidentId),
  })
}

export function useCreateActionItem(teamId: string, incidentId: string) {
  const queryClient = useQueryClient()
  const queryKey = actionItemsQueryKey(teamId, incidentId)

  return useMutation({
    mutationFn: (input: NewActionItemInput) => actionItemsApi.createActionItem(teamId, incidentId, input),
    onSuccess: (item) => {
      queryClient.setQueryData<{ items: ActionItem[] }>(queryKey, (current) => ({
        items: [...(current?.items ?? []), item],
      }))
      queryClient.invalidateQueries({ queryKey: eventsQueryKey(teamId, incidentId) })
    },
  })
}

export function useCompleteActionItem(teamId: string, incidentId: string) {
  const queryClient = useQueryClient()
  const queryKey = actionItemsQueryKey(teamId, incidentId)

  return useMutation({
    mutationFn: (actionItemId: string) => actionItemsApi.completeActionItem(teamId, incidentId, actionItemId),
    onSuccess: (updated) => {
      queryClient.setQueryData<{ items: ActionItem[] }>(queryKey, (current) => ({
        items: (current?.items ?? []).map((item) => (item.id === updated.id ? updated : item)),
      }))
      queryClient.invalidateQueries({ queryKey: eventsQueryKey(teamId, incidentId) })
    },
  })
}

export function useReopenActionItem(teamId: string, incidentId: string) {
  const queryClient = useQueryClient()
  const queryKey = actionItemsQueryKey(teamId, incidentId)

  return useMutation({
    mutationFn: (actionItemId: string) => actionItemsApi.reopenActionItem(teamId, incidentId, actionItemId),
    onSuccess: (updated) => {
      queryClient.setQueryData<{ items: ActionItem[] }>(queryKey, (current) => ({
        items: (current?.items ?? []).map((item) => (item.id === updated.id ? updated : item)),
      }))
      queryClient.invalidateQueries({ queryKey: eventsQueryKey(teamId, incidentId) })
    },
  })
}
