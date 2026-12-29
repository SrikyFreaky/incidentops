import type { IncidentStatus, Severity } from './types'

export function severityPillClass(severity: Severity): string {
  switch (severity) {
    case 'critical':
      return 'pill pill-critical'
    case 'high':
      return 'pill pill-high'
    default:
      return 'pill pill-neutral'
  }
}

export function statusPillClass(status: IncidentStatus): string {
  switch (status) {
    case 'investigating':
      return 'pill pill-high'
    case 'resolved':
      return 'pill pill-success'
    default:
      return 'pill pill-neutral'
  }
}
