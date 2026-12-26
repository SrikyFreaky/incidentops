import { useCurrentUser } from '../hooks/useAuth'
import { useClaimRole, useReleaseRole, useRoleClaimsList } from '../hooks/useRoles'
import type { IncidentRoleClaim, IncidentRoleName } from '../types'

const ROLES: IncidentRoleName[] = ['commander', 'responder', 'observer']

interface RoleClaimsProps {
  teamId: string
  incidentId: string
}

export function RoleClaims({ teamId, incidentId }: RoleClaimsProps) {
  const { data: currentUser } = useCurrentUser()
  const rolesQuery = useRoleClaimsList(teamId, incidentId)
  const claimRole = useClaimRole(teamId, incidentId)
  const releaseRole = useReleaseRole(teamId, incidentId)

  if (rolesQuery.status === 'pending') return <p role="status">Loading roles…</p>
  if (rolesQuery.status === 'error') return <p role="alert">Couldn't load roles.</p>

  const claims = rolesQuery.data.items

  function findClaim(role: IncidentRoleName): IncidentRoleClaim | undefined {
    return claims.find((claim) => claim.role === role)
  }

  return (
    <div>
      <h3>Roles</h3>
      {(claimRole.isError || releaseRole.isError) && (
        <p role="alert">{(claimRole.error ?? releaseRole.error)?.message}</p>
      )}
      <ul aria-label="Incident roles">
        {ROLES.map((role) => {
          const claim = findClaim(role)
          const isMine = claim?.userId === currentUser?.id

          return (
            <li key={role}>
              <strong>{role}</strong> —{' '}
              {claim ? (isMine ? 'you' : 'claimed') : 'unclaimed'}
              {!claim && (
                <button type="button" onClick={() => claimRole.mutate(role)} disabled={claimRole.isPending}>
                  Claim
                </button>
              )}
              {claim && (
                <button
                  type="button"
                  onClick={() => releaseRole.mutate(role)}
                  disabled={releaseRole.isPending}
                >
                  Release
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
