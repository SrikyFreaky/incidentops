import { useState } from 'react'
import { useCurrentUser } from '../hooks/useAuth'
import { useClaimRole, useReleaseRole, useRoleClaimsList } from '../hooks/useRoles'
import type { IncidentRoleClaim, IncidentRoleName } from '../types'

const ROLES: IncidentRoleName[] = ['commander', 'responder', 'observer']

interface RoleClaimsProps {
  teamId: string
  incidentId: string
  isTeamAdmin: boolean
}

export function RoleClaims({ teamId, incidentId, isTeamAdmin }: RoleClaimsProps) {
  const { data: currentUser } = useCurrentUser()
  const rolesQuery = useRoleClaimsList(teamId, incidentId)
  const claimRole = useClaimRole(teamId, incidentId)
  const releaseRole = useReleaseRole(teamId, incidentId)

  // Tracks only the one role currently being claimed/released, instead of
  // disabling every row off the mutation hooks' own `isPending` (which is
  // shared across all three roles since there's one claimRole/releaseRole
  // instance for the whole list) — without this, clicking one role's
  // button visibly disables and re-enables all three at once.
  const [pendingRole, setPendingRole] = useState<IncidentRoleName | null>(null)

  if (rolesQuery.status === 'pending') return <p role="status">Loading roles…</p>
  if (rolesQuery.status === 'error') return <p role="alert">Couldn't load roles.</p>

  const claims = rolesQuery.data.items

  function findClaim(role: IncidentRoleName): IncidentRoleClaim | undefined {
    return claims.find((claim) => claim.role === role)
  }

  function handleClaim(role: IncidentRoleName) {
    setPendingRole(role)
    claimRole.mutate(role, { onSettled: () => setPendingRole(null) })
  }

  function handleRelease(role: IncidentRoleName) {
    setPendingRole(role)
    releaseRole.mutate(role, { onSettled: () => setPendingRole(null) })
  }

  return (
    <div className="card card-pad">
      <h3>Roles</h3>
      {(claimRole.isError || releaseRole.isError) && (
        <p role="alert" className="field-error">
          {(claimRole.error ?? releaseRole.error)?.message}
        </p>
      )}
      <ul aria-label="Incident roles" className="section-spacing">
        {ROLES.map((role) => {
          const claim = findClaim(role)
          const isMine = claim?.userId === currentUser?.id
          const isRowPending = pendingRole === role
          // Only the owner or a team admin can release a claimed role —
          // showing the button to anyone else would just produce a
          // guaranteed 403 on click, so it's left out rather than shown
          // and immediately failing.
          const canRelease = claim && (isMine || isTeamAdmin)

          return (
            <li key={role} className="mini-row">
              <span className="mini-row-label">
                <span className="mini-row-role">{role}</span> —{' '}
                {claim ? (isMine ? 'you' : 'claimed') : 'unclaimed'}
              </span>
              <span className="mini-row-actions">
                {!claim && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => handleClaim(role)} disabled={isRowPending}>
                    {isRowPending ? 'Claiming…' : 'Claim'}
                  </button>
                )}
                {canRelease && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => handleRelease(role)} disabled={isRowPending}>
                    {isRowPending ? 'Releasing…' : 'Release'}
                  </button>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
