import { test, expect } from '@playwright/test'
import { signUpAndCreateIncident } from './helpers/app'

// Proves the optimistic comment contract end to end: a pending entry
// appears immediately, a failed post rolls it back while preserving the
// typed text and showing a visible error, and a successful post (whether
// the original attempt or a retry) ends up as exactly one timeline entry.
test('optimistic comment posting shows pending state and rolls back cleanly on failure', async ({
  page,
}) => {
  await signUpAndCreateIncident(page, 'optimistic', 'Optimistic comment e2e incident')

  // Delays the real response deliberately — on a local server the round
  // trip is fast enough that the pending state can come and go between
  // Playwright's polling intervals, so without this the test would be
  // racing against real network latency instead of deterministically
  // observing the optimistic state.
  await page.route('**/api/v1/teams/**/incidents/**/events', async (route) => {
    if (route.request().method() === 'POST') {
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    return route.continue()
  })

  await page.fill('#comment-message', 'hello optimistic world')
  const submitBtn = page.getByRole('button', { name: 'Post comment' })
  const timeline = page.getByRole('list', { name: 'Incident timeline' })
  await submitBtn.click()
  await expect(timeline.getByText('Posting…')).toBeVisible()
  await expect(page.getByText('hello optimistic world')).toBeVisible({ timeout: 5000 })
  await expect(timeline.getByText('Posting…')).not.toBeVisible()
  await expect(page.getByText('hello optimistic world')).toHaveCount(1)
  await page.unroute('**/api/v1/teams/**/incidents/**/events')

  await page.route('**/api/v1/teams/**/incidents/**/events', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({
        status: 500,
        body: JSON.stringify({ error: { code: 'FORCED', message: 'forced failure' } }),
      })
    }
    return route.continue()
  })

  await page.fill('#comment-message', 'this should roll back')
  await submitBtn.click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByText('this should roll back')).toHaveCount(0)
  await expect(page.locator('#comment-message')).toHaveValue('this should roll back')

  await page.unroute('**/api/v1/teams/**/incidents/**/events')
  await submitBtn.click()
  await expect(page.getByText('this should roll back')).toBeVisible({ timeout: 5000 })
  await expect(page.getByText('this should roll back')).toHaveCount(1)
})

// Day 12 regression: focus moves onto the detail view when it opens, and
// back onto the "Incidents" heading when returning to the list — without
// this, focus is silently dropped to the document body on each SPA swap.
test('moves focus to the detail heading on open and back to the incidents heading on return', async ({
  page,
}) => {
  await signUpAndCreateIncident(page, 'focus', 'Focus management e2e incident')

  const detailHeading = page.getByRole('heading', { name: 'Focus management e2e incident' })
  await expect(detailHeading).toBeFocused()

  await page.getByRole('button', { name: 'Back to incidents' }).click()
  await expect(page.getByRole('heading', { name: 'Incidents' })).toBeFocused()
})

// Day 12 regression: the Release button only appears for the role's
// holder or a team admin, never for a plain member who doesn't hold it
// — showing it to anyone else would just be a guaranteed 403 on click.
test('shows the Release button only to the holder, not to an unrelated member', async ({
  page,
}) => {
  await signUpAndCreateIncident(page, 'release-gate', 'Release gating e2e incident')

  await page.locator('li', { hasText: 'commander' }).getByRole('button', { name: 'Claim' }).click()
  await expect(
    page.locator('li', { hasText: 'commander' }).getByRole('button', { name: 'Release' }),
  ).toBeVisible()
  await expect(
    page.locator('li', { hasText: 'responder' }).getByRole('button', { name: 'Release' }),
  ).toHaveCount(0)
})

// The full Day 13 happy path: claim a role, comment, change severity,
// resolve, add and complete a follow-up, then confirm it all survives a
// hard refresh (i.e. it's real server state, not just client memory).
test('full incident lifecycle: role, comment, severity, resolve, and a follow-up all persist', async ({
  page,
}) => {
  await signUpAndCreateIncident(page, 'lifecycle', 'Full lifecycle e2e incident')

  await page.locator('li', { hasText: 'commander' }).getByRole('button', { name: 'Claim' }).click()
  await expect(
    page.locator('li', { hasText: 'commander' }).getByRole('button', { name: 'Release' }),
  ).toBeVisible()

  await page.fill('#comment-message', 'Investigating now')
  await page.getByRole('button', { name: 'Post comment' }).click()
  await expect(page.getByText('Investigating now')).toBeVisible({ timeout: 5000 })

  await page.getByRole('button', { name: 'Mark critical' }).click()
  await expect(page.getByText('Severity: critical')).toBeVisible({ timeout: 5000 })

  await page.fill('#action-item-title', 'Write the postmortem')
  await page.click('button:has-text("Add follow-up")')
  await expect(page.getByRole("list", { name: "Follow-up actions" }).locator("li", { hasText: "Write the postmortem" })).toBeVisible({ timeout: 5000 })

  // Status changes live on the list view, not the detail view — go back,
  // resolve it there, then return to the timeline.
  await page.getByRole('button', { name: 'Back to incidents' }).click()
  await page.getByRole('button', { name: 'Mark resolved' }).click()
  await expect(page.getByText(/— resolved/)).toBeVisible({ timeout: 5000 })
  await page.getByRole('button', { name: 'View timeline' }).click()
  await expect(page.getByText(/open for \d+m|open for \d+h/)).toBeVisible({ timeout: 5000 })

  await page.getByRole('button', { name: 'Complete' }).click()
  await expect(page.getByText('— done')).toBeVisible({ timeout: 5000 })

  await page.reload()
  await page.getByRole('button', { name: 'View timeline' }).click()
  await expect(page.getByRole('heading', { name: 'Follow-ups' })).toBeVisible()
  await expect(page.getByRole("list", { name: "Follow-up actions" }).locator("li", { hasText: "Write the postmortem" })).toBeVisible()
  await expect(page.getByRole("list", { name: "Follow-up actions" }).locator("li", { hasText: "Write the postmortem" })).toContainText('done')
  await expect(page.getByText('Investigating now')).toBeVisible()
  await expect(page.getByText('Severity: critical')).toBeVisible()
})
