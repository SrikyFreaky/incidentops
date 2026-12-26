import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { API_BASE_URL } from '../api/httpClient'

// Subscribes to the incident's SSE stream and refetches the relevant
// data whenever the server signals a change — keeps the database as the
// source of truth (the stream only carries "something changed," never
// the actual payload), so a duplicate or out-of-order signal is never
// wrong, just an extra harmless refetch.
export function useIncidentStream(teamId: string, incidentId: string) {
  const queryClient = useQueryClient()

  useEffect(() => {
    function refetchIncidentData() {
      queryClient.invalidateQueries({ queryKey: ['incidents', teamId, incidentId] })
      // Also refreshes this incident's own status/severity/resolvedAt as
      // shown in the list — someone else may have changed those too.
      queryClient.invalidateQueries({ queryKey: ['incidents', teamId] })
    }

    // Cross-origin in production (client and API on different Render
    // domains) — `withCredentials` is required for the session cookie to
    // be sent, same reasoning as `credentials: 'include'` in apiFetch.
    const source = new EventSource(
      `${API_BASE_URL}/api/v1/teams/${teamId}/incidents/${incidentId}/stream`,
      { withCredentials: true },
    )

    // Fires on the initial connection AND every automatic reconnect
    // (EventSource reconnects on its own after a drop). Refetching here
    // too — not just on `message` — is what catches up on anything that
    // happened while disconnected, since a missed signal is otherwise
    // simply gone.
    source.onopen = refetchIncidentData
    source.onmessage = refetchIncidentData

    return () => source.close()
  }, [teamId, incidentId, queryClient])
}
