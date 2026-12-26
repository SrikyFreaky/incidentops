import { useState } from 'react'
import { AuthForm } from './components/AuthForm'
import { IncidentsWorkspace } from './components/IncidentsWorkspace'
import { TeamPicker } from './components/TeamPicker'
import { ApiRequestError } from './api/httpClient'
import { useCurrentUser, useLogout } from './hooks/useAuth'
import './App.css'

const SELECTED_TEAM_STORAGE_KEY = 'incidentops.selectedTeamId'

function App() {
  const { data: currentUser, status, error, refetch } = useCurrentUser()
  const logout = useLogout()
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(() =>
    localStorage.getItem(SELECTED_TEAM_STORAGE_KEY),
  )

  function selectTeam(teamId: string) {
    localStorage.setItem(SELECTED_TEAM_STORAGE_KEY, teamId)
    setSelectedTeamId(teamId)
  }

  function switchTeam() {
    localStorage.removeItem(SELECTED_TEAM_STORAGE_KEY)
    setSelectedTeamId(null)
    // Clear filter params so the next team's workspace doesn't pick up this
    // team's leftover filter state from the URL on mount.
    window.history.replaceState(null, '', window.location.pathname)
  }

  if (status === 'pending') {
    return <p role="status">Loading…</p>
  }

  // A 401 means "not signed in" — show the login screen. Any other error
  // (network down, server error) is a different situation entirely and
  // was previously indistinguishable from "not signed in," which would
  // show a login form during a real outage with no indication anything
  // was wrong.
  if (status === 'error' && !(error instanceof ApiRequestError && error.status === 401)) {
    return (
      <main>
        <p role="alert">Couldn't reach the server. Check your connection and try again.</p>
        <button type="button" onClick={() => refetch()}>
          Retry
        </button>
      </main>
    )
  }

  if (!currentUser) {
    return (
      <main>
        <AuthForm />
      </main>
    )
  }

  return (
    <div>
      <header>
        <span>Signed in as {currentUser.displayName}</span>
        <button type="button" onClick={() => logout.mutate()}>
          Log out
        </button>
      </header>

      {selectedTeamId ? (
        <IncidentsWorkspace teamId={selectedTeamId} onSwitchTeam={switchTeam} />
      ) : (
        <main>
          <TeamPicker onSelect={selectTeam} />
        </main>
      )}
    </div>
  )
}

export default App
