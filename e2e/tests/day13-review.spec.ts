import { test, expect } from '@playwright/test'
import { signUpAndCreateIncident, signUpOnly, currentUserId } from './helpers/app'
import { addTeamMember } from './helpers/testDb'

// The owner picker is populated from the real team-members endpoint, so
// this proves the whole path: a real member appears in the dropdown,
// selecting them persists as the follow-up's ownerId, and it survives a
// reload (real server state, not just client memory).
//
// There's no invite/join feature yet, so a brand-new team only ever has
// its creator as a member (always ADMIN — see teamsService.createTeam).
// This test assigns that same creator as the owner of their own
// follow-up, which already exercises the real dropdown-populate ->
// select -> persist path end to end. Cross-team owner rejection is
// already covered at the API layer (server test: "rejects an owner from
// a different team") and isn't retestable through this UI, since the
// dropdown can only ever offer same-team members to begin with.
test('assigns the owner picker dropdown value to a follow-up and it persists', async ({
  page,
}) => {
  await signUpAndCreateIncident(page, 'owner-picker', 'Owner picker e2e incident')

  await page.fill('#action-item-title', 'Rotate the leaked credential')
  const ownerSelect = page.locator('#action-item-owner')
  await expect(ownerSelect.locator('option')).toHaveCount(2) // "No owner" + the one real member
  await ownerSelect.selectOption({ index: 1 })
  await page.click('button:has-text("Add follow-up")')

  const row = page
    .getByRole('list', { name: 'Follow-up actions' })
    .locator('li', { hasText: 'Rotate the leaked credential' })
  await expect(row).toContainText('owner')
  await expect(row).toBeVisible()

  await page.reload()
  await page.getByRole('button', { name: 'View timeline' }).click()
  await expect(
    page
      .getByRole('list', { name: 'Follow-up actions' })
      .locator('li', { hasText: 'Rotate the leaked credential' }),
  ).toContainText('owner')
})

// Proves the observer UI-hiding specifically for a genuine non-admin
// member, not the team's own admin (who always bypasses it). Needs a
// second, non-admin member on the same team to claim observer as —
// see helpers/testDb.ts for why that requires a direct test-only insert
// rather than a UI flow.
test('hides guaranteed-403 controls from a non-admin active observer, keeps them for others', async ({
  page,
  browser,
}) => {
  await signUpAndCreateIncident(page, 'observer-admin', 'Observer UI e2e incident')
  const teamsRes = await page.request.get('http://localhost:4000/api/v1/teams')
  const teamId = (await teamsRes.json()).items[0].id

  // A real follow-up, created as the admin, so the member's view below
  // is hiding its Complete control on an item that actually exists —
  // not just trivially passing because the list is empty.
  await page.fill('#action-item-title', 'Pre-existing follow-up')
  await page.click('button:has-text("Add follow-up")')
  await expect(
    page.getByRole('list', { name: 'Follow-up actions' }).locator('li', { hasText: 'Pre-existing follow-up' }),
  ).toBeVisible()

  // Second browser context: an independent non-admin member of the same
  // team, added directly (no invite feature exists to do this via UI).
  const memberContext = await browser.newContext()
  const memberPage = await memberContext.newPage()
  await signUpOnly(memberPage, 'observer-member')
  const memberId = await currentUserId(memberPage)
  await addTeamMember(teamId, memberId, 'MEMBER')

  // The member has no team of their own selected yet — reload so the
  // team picker reflects the membership just inserted, then open it.
  await memberPage.reload()
  await expect(memberPage.getByText('Choose a team')).toBeVisible()
  await memberPage.getByRole('button', { name: /E2E observer-admin Team/ }).click()
  await expect(memberPage.getByText('Observer UI e2e incident')).toBeVisible()
  await memberPage.getByRole('button', { name: 'View timeline' }).click()
  await expect(memberPage.getByRole('heading', { name: 'Follow-ups' })).toBeVisible()

  // Claims observer as the non-admin member.
  await memberPage
    .locator('li', { hasText: 'observer' })
    .getByRole('button', { name: 'Claim' })
    .click()
  await expect(
    memberPage.locator('li', { hasText: 'observer' }).getByRole('button', { name: 'Release' }),
  ).toBeVisible()

  // Read-only notice shown, mutating controls hidden, for this member —
  // including on the pre-existing follow-up item, which is still visible
  // (view access is kept) but with its Complete button gone.
  await expect(memberPage.getByRole('status').filter({ hasText: 'active observer' })).toBeVisible()
  await expect(memberPage.locator('#comment-message')).toHaveCount(0)
  await expect(memberPage.getByRole('button', { name: /^Mark (low|medium|high|critical)$/ })).toHaveCount(0)
  await expect(memberPage.locator('form[aria-label="Add a follow-up"]')).toHaveCount(0)
  const memberFollowUpRow = memberPage
    .getByRole('list', { name: 'Follow-up actions' })
    .locator('li', { hasText: 'Pre-existing follow-up' })
  await expect(memberFollowUpRow).toBeVisible()
  await expect(memberFollowUpRow.getByRole('button', { name: 'Complete' })).toHaveCount(0)
  await expect(memberPage.getByRole('button', { name: 'Reopen' })).toHaveCount(0)
  // View access and releasing their own role are both still available.
  await expect(memberPage.getByRole('heading', { name: 'Timeline' })).toBeVisible()
  await expect(
    memberPage.locator('li', { hasText: 'observer' }).getByRole('button', { name: 'Release' }),
  ).toBeVisible()

  // Status-change controls live on the list view, not the detail view —
  // a separate component (IncidentList) that was missed in the first
  // pass of this gating. Confirms the member sees a read-only notice and
  // no "Mark ..." status buttons there either, for this specific
  // incident row, while keeping "View timeline".
  await memberPage.getByRole('button', { name: 'Back to incidents' }).click()
  const memberIncidentRow = memberPage
    .getByRole('list', { name: 'Incidents' })
    .locator('li', { hasText: 'Observer UI e2e incident' })
  await expect(memberIncidentRow.getByRole('status')).toContainText('active observer')
  await expect(memberIncidentRow.getByRole('button', { name: /^Mark /, exact: false })).toHaveCount(0)
  await expect(memberIncidentRow.getByRole('button', { name: 'View timeline' })).toBeVisible()
  await memberIncidentRow.getByRole('button', { name: 'View timeline' }).click()
  await expect(memberPage.getByRole('heading', { name: 'Follow-ups' })).toBeVisible()

  // The team admin, viewing the same incident, is unaffected: no notice,
  // all controls present, in both the detail view and the list view.
  await page.reload()
  await page.getByRole('button', { name: 'View timeline' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'active observer' })).toHaveCount(0)
  await expect(page.locator('#comment-message')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Mark (low|medium|high|critical)$/ }).first()).toBeVisible()
  await expect(page.locator('form[aria-label="Add a follow-up"]')).toBeVisible()

  await page.getByRole('button', { name: 'Back to incidents' }).click()
  const adminIncidentRow = page
    .getByRole('list', { name: 'Incidents' })
    .locator('li', { hasText: 'Observer UI e2e incident' })
  await expect(adminIncidentRow.getByRole('status')).toHaveCount(0)
  await expect(adminIncidentRow.getByRole('button', { name: /^Mark (open|investigating|resolved)$/ })).not.toHaveCount(0)

  await memberContext.close()
})
