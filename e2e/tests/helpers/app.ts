import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

export async function signUpAndCreateIncident(
  page: Page,
  label: string,
  incidentTitle: string,
): Promise<void> {
  const suffix = Date.now()
  const email = `e2e-${label}-${suffix}@example.com`

  await page.goto('/')
  await page.getByText("Don't have an account? Sign up").click()
  await page.fill('#signup-display-name', `E2E ${label}`)
  await page.fill('#signup-email', email)
  await page.fill('#signup-password', 'correct horse battery staple')
  await page.click('button[type=submit]')

  await expect(page.getByText('Choose a team')).toBeVisible()
  await page.fill('#team-name', `E2E ${label} Team`)
  await page.click('button[type=submit]')

  await expect(page.getByText('Report an incident')).toBeVisible()
  await page.fill('#incident-title', incidentTitle)
  await page.click('button[type=submit]:has-text("Report incident")')
  await expect(page.getByText(incidentTitle)).toBeVisible()
  await page.getByRole('button', { name: 'View timeline' }).click()
  await expect(page.getByRole('heading', { name: 'Follow-ups' })).toBeVisible()
}

// Signs up a plain account with no team/incident of its own — used to
// get a second, independent user id for membership/ownership scenarios.
export async function signUpOnly(page: Page, label: string): Promise<string> {
  const suffix = Date.now()
  const email = `e2e-${label}-${suffix}@example.com`

  await page.goto('/')
  await page.getByText("Don't have an account? Sign up").click()
  await page.fill('#signup-display-name', `E2E ${label}`)
  await page.fill('#signup-email', email)
  await page.fill('#signup-password', 'correct horse battery staple')
  await page.click('button[type=submit]')
  await expect(page.getByText('Choose a team')).toBeVisible()

  return email
}

export async function currentUserId(page: Page): Promise<string> {
  const res = await page.request.get('http://localhost:4000/api/v1/auth/me')
  const body = await res.json()
  return body.id
}
