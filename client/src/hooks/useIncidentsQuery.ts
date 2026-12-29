import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import {
  archiveIncident,
  createIncident,
  fetchIncidents,
  updateIncidentSeverity,
  updateIncidentStatus,
  type IncidentFilters,
  type ListIncidentsResult,
} from '../api/incidentsApi'
import type { Incident, IncidentStatus, NewIncidentInput, Severity } from '../types'

type IncidentPages = InfiniteData<ListIncidentsResult, string | undefined>

function incidentsQueryKey(teamId: string, filters: IncidentFilters) {
  return ['incidents', teamId, filters.status, filters.severity] as const
}

// Broader than incidentsQueryKey — matches every filter combination cached
// for this team, so a mutation's effects (e.g. a status change that moves
// an incident out of one filtered view and into another) get picked up by
// all of them on refetch, not just the view that triggered it.
function incidentsQueryKeyPrefix(teamId: string) {
  return ['incidents', teamId] as const
}

export function dedupeIncidentsById(incidents: Incident[]): Incident[] {
  const seen = new Set<string>()
  const result: Incident[] = []
  for (const incident of incidents) {
    if (!seen.has(incident.id)) {
      seen.add(incident.id)
      result.push(incident)
    }
  }
  return result
}

export function useIncidentsList(teamId: string, filters: IncidentFilters) {
  return useInfiniteQuery({
    queryKey: incidentsQueryKey(teamId, filters),
    queryFn: ({ pageParam }) => fetchIncidents(teamId, filters, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  })
}

export function useCreateIncident(teamId: string, filters: IncidentFilters) {
  const queryClient = useQueryClient()
  const queryKey = incidentsQueryKey(teamId, filters)

  return useMutation({
    mutationFn: (input: NewIncidentInput) => createIncident(teamId, input),
    onMutate: async (input: NewIncidentInput) => {
      await queryClient.cancelQueries({ queryKey })
      const previous = queryClient.getQueryData<IncidentPages>(queryKey)

      // A freshly created incident is always status "open" — only insert
      // it into the currently active filtered view if it would actually
      // match; otherwise leave this cache alone and let the post-success
      // invalidation (which refetches every filter combination) handle it.
      const matchesActiveFilter =
        (filters.status === 'all' || filters.status === 'open') &&
        (filters.severity === 'all' || filters.severity === input.severity)

      if (matchesActiveFilter && previous) {
        const optimisticIncident: Incident = {
          id: `optimistic-${crypto.randomUUID()}`,
          title: input.title,
          description: input.description,
          severity: input.severity,
          status: 'open',
          createdAt: new Date().toISOString(),
          resolvedAt: null,
          durationMs: null,
        }
        const [firstPage, ...rest] = previous.pages
        queryClient.setQueryData<IncidentPages>(queryKey, {
          ...previous,
          pages: [
            { ...firstPage, items: [optimisticIncident, ...firstPage.items] },
            ...rest,
          ],
        })
      }

      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKey, context.previous)
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: incidentsQueryKeyPrefix(teamId) })
    },
  })
}

export function useChangeIncidentStatus(teamId: string, filters: IncidentFilters) {
  const queryClient = useQueryClient()
  const queryKey = incidentsQueryKey(teamId, filters)

  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: IncidentStatus }) =>
      updateIncidentStatus(teamId, id, status),
    onMutate: async ({ id, status }) => {
      await queryClient.cancelQueries({ queryKey })
      const previous = queryClient.getQueryData<IncidentPages>(queryKey)

      // Intentionally not removing the incident here even if `status` no
      // longer matches the active filter — that's left to the real
      // refetch below, rather than guessed at optimistically.
      if (previous) {
        queryClient.setQueryData<IncidentPages>(queryKey, {
          ...previous,
          pages: previous.pages.map((page) => ({
            ...page,
            items: page.items.map((incident) =>
              incident.id === id ? { ...incident, status } : incident,
            ),
          })),
        })
      }

      return { previous }
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKey, context.previous)
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: incidentsQueryKeyPrefix(teamId) })
    },
  })
}

export function useChangeIncidentSeverity(teamId: string, filters: IncidentFilters) {
  const queryClient = useQueryClient()
  const queryKey = incidentsQueryKey(teamId, filters)

  return useMutation({
    mutationFn: ({ id, severity }: { id: string; severity: Severity }) =>
      updateIncidentSeverity(teamId, id, severity),
    onMutate: async ({ id, severity }) => {
      await queryClient.cancelQueries({ queryKey })
      const previous = queryClient.getQueryData<IncidentPages>(queryKey)

      if (previous) {
        queryClient.setQueryData<IncidentPages>(queryKey, {
          ...previous,
          pages: previous.pages.map((page) => ({
            ...page,
            items: page.items.map((incident) =>
              incident.id === id ? { ...incident, severity } : incident,
            ),
          })),
        })
      }

      return { previous }
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKey, context.previous)
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: incidentsQueryKeyPrefix(teamId) })
    },
  })
}

export function useArchiveIncident(teamId: string, filters: IncidentFilters) {
  const queryClient = useQueryClient()
  const queryKey = incidentsQueryKey(teamId, filters)

  return useMutation({
    mutationFn: (id: string) => archiveIncident(teamId, id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey })
      const previous = queryClient.getQueryData<IncidentPages>(queryKey)

      if (previous) {
        queryClient.setQueryData<IncidentPages>(queryKey, {
          ...previous,
          pages: previous.pages.map((page) => ({
            ...page,
            items: page.items.filter((incident) => incident.id !== id),
          })),
        })
      }

      return { previous }
    },
    onError: (_error, _id, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKey, context.previous)
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: incidentsQueryKeyPrefix(teamId) })
    },
  })
}
