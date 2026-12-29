import { test, expect } from '@playwright/test'

// Proves the plan's own "live update in two browser windows" requirement
// for real — not an assumption, an actual second page in the same
// session seeing changes made in the first, without a manual reload.
test('comment, role claim, and archive all propagate live to a second window', async ({
  page,
  context,
}) => {
  const suffix = Date.now()
  const email = `e2e-realtime-${suffix}@example.com`

  // Window A: signs up, creates a team + incident, opens its timeline.
  await page.goto('/')
  await page.getByText("Don't have an account? Sign up").click()
  await page.fill('#signup-display-name', 'E2E Realtime Tester')
  await page.fill('#signup-email', email)
  await page.fill('#signup-password', 'correct horse battery staple')
  await page.click('button[type=submit]')

  await expect(page.getByText('Choose a team')).toBeVisible()
  await page.fill('#team-name', 'E2E Realtime Team')
  await page.click('button[type=submit]')

  await expect(page.getByText('Report an incident')).toBeVisible()
  await page.fill('#incident-title', 'Realtime e2e incident')
  await page.click('button[type=submit]:has-text("Report incident")')
  await expect(page.getByText('Realtime e2e incident')).toBeVisible()
  await page.click('button:has-text("View timeline")')
  await expect(page.getByText('Roles')).toBeVisible()

  // Window B: same browser context (shares the session cookie + the
  // localStorage-remembered team), navigated to the same incident
  // through the UI — there's no router to deep-link into yet.
  const pageB = await context.newPage()
  await pageB.goto('/')
  await expect(pageB.getByText('Report an incident')).toBeVisible()
  await pageB.click('button:has-text("View timeline")')
  await expect(pageB.getByText('Roles')).toBeVisible()

  // Comment posted in A appears in B without a manual reload.
  await page.fill('#comment-message', 'Posted from window A')
  await page.click('button[type=submit]:has-text("Post comment")')
  await expect(pageB.getByText('Posted from window A')).toBeVisible({ timeout: 10_000 })

  // Role claim in A appears in B. Both pages are the SAME signed-in user
  // (one shared browser context) — asserting on the "Release" button
  // specifically, not on the word "claimed", since "unclaimed" contains
  // "claimed" as a substring and Playwright's text matching is substring
  // by default. An earlier version of this test used `getByText('claimed')`
  // here and passed even when nothing had actually propagated, because
  // "unclaimed" satisfied it trivially — caught via a live production
  // smoke test where the screenshot showed the role still unclaimed
  // despite the assertion reporting success.
  await page.locator('li', { hasText: 'commander' }).getByRole('button', { name: 'Claim' }).click()
  await expect(
    pageB.locator('li', { hasText: 'commander' }).getByRole('button', { name: 'Release' }),
  ).toBeVisible({ timeout: 10_000 })

  // Archiving the incident in A (back on the list view) bounces B back to
  // the list too, since the incidents-list refetch (triggered by the
  // same broadcast) removes it from B's cached data. Archiving now asks
  // for confirmation first (a native `window.confirm`, auto-dismissed by
  // Playwright unless a handler accepts it).
  await page.click('button:has-text("Back to incidents")')
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'Archive' }).click()
  await expect(pageB.getByText('Report an incident')).toBeVisible({ timeout: 10_000 })
  await expect(pageB.getByText('Realtime e2e incident')).not.toBeVisible()
})

// Proves the reconnect-and-catch-up path specifically: a change made
// entirely while the browser is offline still shows up once it
// reconnects, without any manual action.
test('catches up on changes made while disconnected', async ({ page, context }) => {
  const suffix = Date.now()
  const email = `e2e-reconnect-${suffix}@example.com`

  await page.goto('/')
  await page.getByText("Don't have an account? Sign up").click()
  await page.fill('#signup-display-name', 'E2E Reconnect Tester')
  await page.fill('#signup-email', email)
  await page.fill('#signup-password', 'correct horse battery staple')
  await page.click('button[type=submit]')

  await expect(page.getByText('Choose a team')).toBeVisible()
  await page.fill('#team-name', 'E2E Reconnect Team')
  await page.click('button[type=submit]')

  await expect(page.getByText('Report an incident')).toBeVisible()
  await page.fill('#incident-title', 'Reconnect e2e incident')
  await page.click('button[type=submit]:has-text("Report incident")')
  await expect(page.getByText('Reconnect e2e incident')).toBeVisible()
  await page.click('button:has-text("View timeline")')
  await expect(page.getByText('Roles')).toBeVisible()

  const cookies = await context.cookies()
  const sessionCookie = cookies.find((c) => c.name === 'connect.sid')
  const teamsRes = await page.request.get('http://localhost:4000/api/v1/teams', {
    headers: { Cookie: `connect.sid=${sessionCookie!.value}` },
  })
  const teamId = (await teamsRes.json()).items[0].id
  const incidentsRes = await page.request.get(
    `http://localhost:4000/api/v1/teams/${teamId}/incidents`,
    { headers: { Cookie: `connect.sid=${sessionCookie!.value}` } },
  )
  const incidentId = (await incidentsRes.json()).items[0].id

  await context.setOffline(true)
  await page.waitForTimeout(1000)

  // A change via a request that never goes through this page at all —
  // standing in for a teammate's action while this window was offline.
  await page.request.post(
    `http://localhost:4000/api/v1/teams/${teamId}/incidents/${incidentId}/events`,
    {
      headers: { Cookie: `connect.sid=${sessionCookie!.value}`, 'Content-Type': 'application/json' },
      data: { message: 'Happened while disconnected' },
    },
  )

  await context.setOffline(false)

  await expect(page.getByText('Happened while disconnected')).toBeVisible({ timeout: 15_000 })
})
