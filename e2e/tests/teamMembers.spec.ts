import { test, expect } from '@playwright/test'
import { signUpAndCreateIncident, signUpOnly } from './helpers/app'

// Covers the admin-only team membership UI end to end: adding an existing
// user by email, promoting them to admin, then removing them — plus
// confirming a non-admin never sees the "Manage team" entry point at all
// (same reasoning as the other guaranteed-403 controls hidden elsewhere).
test('an admin can add, promote, and remove a team member', async ({ page, browser }) => {
  await signUpAndCreateIncident(page, 'team-admin', 'Team members e2e incident')
  await page.getByRole('button', { name: 'Back to incidents' }).click()

  const memberContext = await browser.newContext()
  const memberPage = await memberContext.newPage()
  const memberEmail = await signUpOnly(memberPage, 'team-member')

  await page.getByRole('button', { name: 'Manage team' }).click()
  await expect(page.getByRole('heading', { name: 'Team members' })).toBeVisible()

  await page.fill('#member-email', memberEmail)
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/members') && r.request().method() === 'POST'),
    page.click('button[type=submit]:has-text("Add member")'),
  ])

  const memberRow = page.locator('li', { hasText: memberEmail })
  await expect(memberRow).toBeVisible()
  await expect(memberRow.locator('select')).toHaveValue('MEMBER')

  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/members/') && r.request().method() === 'PATCH'),
    memberRow.locator('select').selectOption('ADMIN'),
  ])
  await expect(memberRow.locator('select')).toHaveValue('ADMIN')

  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/members/') && r.request().method() === 'DELETE'),
    memberRow.getByRole('button', { name: 'Remove' }).click(),
  ])
  await expect(page.locator('li', { hasText: memberEmail })).toHaveCount(0)
  await memberContext.close()
})

test('a non-admin member never sees the Manage team entry point', async ({ page, browser }) => {
  await signUpAndCreateIncident(page, 'non-admin-owner', 'Non-admin manage-team incident')
  await page.getByRole('button', { name: 'Back to incidents' }).click()
  await page.getByRole('button', { name: 'Manage team' }).click()

  const memberContext = await browser.newContext()
  const memberPage = await memberContext.newPage()
  const memberEmail = await signUpOnly(memberPage, 'non-admin-member')
  await page.fill('#member-email', memberEmail)
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/members') && r.request().method() === 'POST'),
    page.click('button[type=submit]:has-text("Add member")'),
  ])
  await page.getByRole('button', { name: 'Back to incidents' }).click()

  // The member we just added needs a selected team to land in the
  // workspace at all, same as every other cross-account test in this
  // suite (there's no invite link, just direct DB/API membership). A
  // reload forces a fresh teams fetch, since the membership was created
  // after memberPage's own initial (empty) teams query already ran.
  await memberPage.reload()
  await expect(memberPage.getByText('Choose a team')).toBeVisible()
  await memberPage.getByText(/E2E non-admin-owner Team/).first().click()
  await expect(memberPage.getByText('Report an incident')).toBeVisible()

  await expect(memberPage.getByRole('button', { name: 'Manage team' })).toHaveCount(0)
  await memberContext.close()
})

// Demoting yourself invalidates the teams list (not just the members
// list), so `isTeamAdmin` recomputes and the admin-only Manage team view
// kicks you back to the normal workspace instead of staying open with
// stale admin state until a reload.
test('self-demoting while another admin exists kicks you out of the Manage team view', async ({
  page,
  browser,
}) => {
  await signUpAndCreateIncident(page, 'self-demote-owner', 'Self-demote e2e incident')
  await page.getByRole('button', { name: 'Back to incidents' }).click()

  const otherContext = await browser.newContext()
  const otherPage = await otherContext.newPage()
  const otherAdminEmail = await signUpOnly(otherPage, 'self-demote-other-admin')

  await page.getByRole('button', { name: 'Manage team' }).click()
  await page.fill('#member-email', otherAdminEmail)
  await page.selectOption('#member-role', 'ADMIN')
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/members') && r.request().method() === 'POST'),
    page.click('button[type=submit]:has-text("Add member")'),
  ])

  const selfRow = page.locator('li', { hasText: 'you' })
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/members/') && r.request().method() === 'PATCH'),
    selfRow.locator('select').selectOption('MEMBER'),
  ])

  await expect(page.getByRole('heading', { name: 'Team members' })).toHaveCount(0)
  await expect(page.getByText('Report an incident')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Manage team' })).toHaveCount(0)
  await otherContext.close()
})
