import { test, expect } from '@playwright/test'

// Proves the fix for the bug a prior review caught: client-side filtering
// over a cursor-paginated list silently missed matches past the first
// page. Filtering is now server-side and cursor-paginated together, so
// this seeds a page-spanning set (25 incidents against a page size of 20)
// and checks filtering, reload persistence, and load-more all agree with
// each other, not just individually.
test('filters, reload persistence, and load-more agree on a page-spanning seeded set', async ({
  page,
  context,
}) => {
  const suffix = Date.now()
  const email = `e2e-filters-${suffix}@example.com`

  await page.goto('/')
  await page.getByText("Don't have an account? Sign up").click()
  await page.fill('#signup-display-name', 'E2E Filters Tester')
  await page.fill('#signup-email', email)
  await page.fill('#signup-password', 'correct horse battery staple')
  await page.click('button[type=submit]')

  await expect(page.getByText('Choose a team')).toBeVisible()
  await page.fill('#team-name', 'E2E Filters Team')
  await page.click('button[type=submit]')
  await expect(page.getByText('Report an incident')).toBeVisible()

  // Seed 25 incidents directly through the API, not the form — seeding a
  // page-spanning set through 25 UI interactions would make this test
  // slow without exercising anything the filter/load-more logic doesn't
  // already cover elsewhere. What matters here is the resulting server
  // state, not how it got there.
  const cookies = await context.cookies()
  const sessionCookie = cookies.find((c) => c.name === 'connect.sid')
  const authHeader = {
    Cookie: `connect.sid=${sessionCookie!.value}`,
    'Content-Type': 'application/json',
  }
  const teamsRes = await page.request.get('http://localhost:4000/api/v1/teams', {
    headers: authHeader,
  })
  const teamId = (await teamsRes.json()).items[0].id

  // Alternating severities so the critical subset (13 of 25) spans more
  // than one page at the server's page size (20) and doesn't land exactly
  // on a page-size boundary either.
  const incidentIds: string[] = []
  for (let i = 0; i < 25; i += 1) {
    const severity = i % 2 === 0 ? 'critical' : 'low'
    const res = await page.request.post(
      `http://localhost:4000/api/v1/teams/${teamId}/incidents`,
      { headers: authHeader, data: { title: `Seeded incident ${i}`, description: '', severity } },
    )
    incidentIds.push((await res.json()).id)
  }

  await page.reload()
  await expect(page.getByText('Report an incident')).toBeVisible()

  // Unfiltered: first page caps at 20, Load more reveals the rest.
  await expect(page.locator('ul[aria-label="Incidents"] li')).toHaveCount(20)
  await page.click('button:has-text("Load more")')
  await expect(page.getByText('All incidents loaded.')).toBeVisible({ timeout: 10_000 })
  await expect(page.locator('ul[aria-label="Incidents"] li')).toHaveCount(25)

  // Filter to critical (13 of the 25) — all 13 must surface via load-more,
  // not silently cap at whatever the first filtered page alone returns.
  await page.selectOption('#filter-severity', 'critical')
  await expect(page.getByText('All incidents loaded.')).toBeVisible({ timeout: 10_000 })
  await expect(page.locator('ul[aria-label="Incidents"] li')).toHaveCount(13)
  const rowTexts = await page.locator('ul[aria-label="Incidents"] li').allTextContents()
  expect(rowTexts.every((text) => / — critical — /.test(text))).toBe(true)

  // The URL alone reproduces the filter after a reload — not just React
  // state that would be lost on a real navigation.
  expect(page.url()).toContain('severity=critical')
  await page.reload()
  await expect(page.getByText('Report an incident')).toBeVisible()
  await expect(page.locator('#filter-severity')).toHaveValue('critical')
  await expect(page.locator('ul[aria-label="Incidents"] li')).toHaveCount(13)

  // A status change that exits the active filter disappears once the
  // mutation's refetch lands — not through any optimistic special-casing
  // for "does this still match."
  await page.selectOption('#filter-status', 'open')
  const firstRow = page.locator('li', { hasText: 'Seeded incident 0' })
  await expect(firstRow).toBeVisible()
  await firstRow.getByRole('button', { name: 'Mark resolved' }).click()
  await expect(page.locator('li', { hasText: 'Seeded incident 0' })).not.toBeVisible({
    timeout: 10_000,
  })

  // Clean up the incidents this test created. The team and user are left
  // behind, same as every other test in this suite — there's no
  // team-delete endpoint, and adding one is out of scope here.
  for (const id of incidentIds) {
    await page.request.delete(`http://localhost:4000/api/v1/teams/${teamId}/incidents/${id}`, {
      headers: authHeader,
    })
  }
})
