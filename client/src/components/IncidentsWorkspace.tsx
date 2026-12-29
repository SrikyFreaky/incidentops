import { useEffect, useRef, useState } from 'react'
import { IncidentDetail } from './IncidentDetail'
import { IncidentFilters } from './IncidentFilters'
import { IncidentForm } from './IncidentForm'
import { IncidentList } from './IncidentList'
import { TeamMembers } from './TeamMembers'
import { useCurrentUser } from '../hooks/useAuth'
import {
  dedupeIncidentsById,
  useArchiveIncident,
  useChangeIncidentSeverity,
  useChangeIncidentStatus,
  useCreateIncident,
  useIncidentsList,
} from '../hooks/useIncidentsQuery'
import { useTeamsList } from '../hooks/useTeams'
import type { IncidentStatus, Severity } from '../types'

interface IncidentsWorkspaceProps {
  teamId: string
  onSwitchTeam: () => void
}

function readFilterParam<T extends string>(name: string, allowed: readonly T[]): T | 'all' {
  const value = new URLSearchParams(window.location.search).get(name)
  return (allowed as readonly string[]).includes(value ?? '') ? (value as T) : 'all'
}

const STATUS_VALUES: IncidentStatus[] = ['open', 'investigating', 'resolved']
const SEVERITY_VALUES: Severity[] = ['low', 'medium', 'high', 'critical']

export function IncidentsWorkspace({ teamId, onSwitchTeam }: IncidentsWorkspaceProps) {
  const [viewingIncidentId, setViewingIncidentId] = useState<string | null>(null)
  const [managingMembers, setManagingMembers] = useState(false)
  const incidentsHeadingRef = useRef<HTMLHeadingElement>(null)
  const wasViewingIncident = useRef(false)
  const [statusFilter, setStatusFilter] = useState<IncidentStatus | 'all'>(() =>
    readFilterParam('status', STATUS_VALUES),
  )
  const [severityFilter, setSeverityFilter] = useState<Severity | 'all'>(() =>
    readFilterParam('severity', SEVERITY_VALUES),
  )
  const filters = { status: statusFilter, severity: severityFilter }

  const incidentsQuery = useIncidentsList(teamId, filters)
  const {
    data,
    status,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = incidentsQuery
  const fetchNextPage = () => incidentsQuery.fetchNextPage()
  const createIncident = useCreateIncident(teamId, filters)
  const changeStatus = useChangeIncidentStatus(teamId, filters)
  const changeSeverity = useChangeIncidentSeverity(teamId, filters)
  const archiveIncident = useArchiveIncident(teamId, filters)
  const teamsQuery = useTeamsList()
  const isTeamAdmin = teamsQuery.data?.items.some((team) => team.id === teamId && team.role === 'ADMIN') ?? false
  const { data: currentUser } = useCurrentUser()

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (statusFilter === 'all') {
      params.delete('status')
    } else {
      params.set('status', statusFilter)
    }
    if (severityFilter === 'all') {
      params.delete('severity')
    } else {
      params.set('severity', severityFilter)
    }
    const query = params.toString()
    const nextUrl = `${window.location.pathname}${query ? `?${query}` : ''}`
    window.history.replaceState(null, '', nextUrl)
  }, [statusFilter, severityFilter])

  const allItems = dedupeIncidentsById(data?.pages.flatMap((page) => page.items) ?? [])
  const viewingIncident = allItems.find((incident) => incident.id === viewingIncidentId)

  // Mirrors the detail view's own focus-on-mount behavior: moves focus
  // back onto the list heading when returning from it, instead of
  // leaving it dropped on the document body.
  useEffect(() => {
    if (!viewingIncident && wasViewingIncident.current) {
      incidentsHeadingRef.current?.focus()
    }
    wasViewingIncident.current = Boolean(viewingIncident)
  }, [viewingIncident])

  if (managingMembers && isTeamAdmin && currentUser) {
    return (
      <TeamMembers teamId={teamId} currentUserId={currentUser.id} onBack={() => setManagingMembers(false)} />
    )
  }

  if (viewingIncident) {
    return (
      <main>
        <IncidentDetail
          teamId={teamId}
          incident={viewingIncident}
          isTeamAdmin={isTeamAdmin}
          onBack={() => setViewingIncidentId(null)}
          onSeverityChange={(severity) => changeSeverity.mutate({ id: viewingIncident.id, severity })}
          severityChangeError={changeSeverity.isError ? changeSeverity.error.message : null}
        />
      </main>
    )
  }

  return (
    <main className="page">
      <div className="page-header">
        <h1>IncidentOps</h1>
        <div className="list-row-actions">
          {isTeamAdmin && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setManagingMembers(true)}>
              Manage team
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={onSwitchTeam}>
            Switch team
          </button>
        </div>
      </div>

      <section className="card card-pad section-spacing">
        <h2>Report an incident</h2>
        <IncidentForm
          onSubmit={async (values) => {
            await createIncident.mutateAsync(values)
          }}
          isSubmitting={createIncident.isPending}
          submitError={createIncident.isError ? createIncident.error.message : null}
        />
      </section>

      <section className="section-spacing">
        <h2 ref={incidentsHeadingRef} tabIndex={-1}>
          Incidents
        </h2>
        {status === 'pending' && (
          <p role="status" className="state-card">
            Loading incidents…
          </p>
        )}
        {status === 'error' && (
          <p role="alert" className="state-card">
            Couldn't load incidents. Try refreshing.
          </p>
        )}
        {status === 'success' && (
          <>
            <IncidentFilters
              status={statusFilter}
              severity={severityFilter}
              onStatusChange={setStatusFilter}
              onSeverityChange={setSeverityFilter}
            />
            <IncidentList
              incidents={allItems}
              isTeamAdmin={isTeamAdmin}
              onStatusChange={(id, nextStatus) => changeStatus.mutate({ id, status: nextStatus })}
              onArchive={(id) => {
                if (window.confirm('Archive this incident? Its history stays on record, but it leaves this list.')) {
                  archiveIncident.mutate(id)
                }
              }}
              onView={(id) => setViewingIncidentId(id)}
              emptyMessage={
                allItems.length === 0 && !hasNextPage
                  ? statusFilter === 'all' && severityFilter === 'all'
                    ? 'No incidents reported. Things are quiet.'
                    : 'No incidents match the selected filters.'
                  : undefined
              }
            />
            {allItems.length > 0 && (
              <div className="list-footer">
                {hasNextPage ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={isFetchingNextPage}
                    onClick={() => fetchNextPage()}
                  >
                    {isFetchingNextPage ? 'Loading more…' : 'Load more'}
                  </button>
                ) : (
                  <p role="status" className="list-row-meta">
                    All incidents loaded.
                  </p>
                )}
                {isFetchNextPageError && (
                  <p role="alert" className="field-error">
                    Couldn't load more incidents.{' '}
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => fetchNextPage()}>
                      Retry
                    </button>
                  </p>
                )}
              </div>
            )}
            {(statusFilter !== 'all' || severityFilter !== 'all') && allItems.length === 0 && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setStatusFilter('all')
                  setSeverityFilter('all')
                }}
              >
                Clear filters
              </button>
            )}
          </>
        )}
      </section>
    </main>
  )
}
