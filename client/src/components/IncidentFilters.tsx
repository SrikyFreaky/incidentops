import type { IncidentStatus, Severity } from '../types'

const STATUSES: IncidentStatus[] = ['open', 'investigating', 'resolved']
const SEVERITIES: Severity[] = ['low', 'medium', 'high', 'critical']

interface IncidentFiltersProps {
  status: IncidentStatus | 'all'
  severity: Severity | 'all'
  onStatusChange: (status: IncidentStatus | 'all') => void
  onSeverityChange: (severity: Severity | 'all') => void
}

export function IncidentFilters({
  status,
  severity,
  onStatusChange,
  onSeverityChange,
}: IncidentFiltersProps) {
  return (
    <div role="group" aria-label="Filter incidents">
      <label htmlFor="filter-status">
        Status
        <select
          id="filter-status"
          value={status}
          onChange={(event) => onStatusChange(event.target.value as IncidentStatus | 'all')}
        >
          <option value="all">All</option>
          {STATUSES.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </label>

      <label htmlFor="filter-severity">
        Severity
        <select
          id="filter-severity"
          value={severity}
          onChange={(event) => onSeverityChange(event.target.value as Severity | 'all')}
        >
          <option value="all">All</option>
          {SEVERITIES.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
