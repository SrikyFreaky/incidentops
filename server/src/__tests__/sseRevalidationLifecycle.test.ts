import { describe, expect, it } from 'vitest'
import {
  REVALIDATION_INTERVAL_MS,
  __getRevalidationPassCountForTests,
  stopIncidentStreamRevalidation,
} from '../realtime/incidentStream'

// This file's own module graph (vitest isolates each test file by
// default), so stopping the timer here doesn't affect the revalidation
// behavior other files' SSE tests depend on.
describe('SSE revalidation timer lifecycle', () => {
  it('is capped at 30 seconds regardless of configuration', () => {
    expect(REVALIDATION_INTERVAL_MS).toBeLessThanOrEqual(30_000)
    expect(REVALIDATION_INTERVAL_MS).toBeGreaterThan(0)
  })

  it('fires automatically on its own, then stops firing once explicitly stopped — no leaked interval', async () => {
    const countAtStart = __getRevalidationPassCountForTests()

    await new Promise((resolve) => setTimeout(resolve, REVALIDATION_INTERVAL_MS * 2.5))
    const countAfterRunning = __getRevalidationPassCountForTests()
    expect(countAfterRunning).toBeGreaterThan(countAtStart)

    stopIncidentStreamRevalidation()
    const countAfterStop = __getRevalidationPassCountForTests()

    await new Promise((resolve) => setTimeout(resolve, REVALIDATION_INTERVAL_MS * 2.5))
    const countAfterWaitingPastStop = __getRevalidationPassCountForTests()
    expect(countAfterWaitingPastStop).toBe(countAfterStop)
  })
})
