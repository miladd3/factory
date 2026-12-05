// M1: the review UI on the demo shop branch, at desktop size and on a phone with touch.
import { test, expect, type Page } from '@playwright/test'
import { expectNoSideScroll, fixture, isMobile } from './fixture.ts'

async function openFiles(page: Page, mobile: boolean) {
  if (mobile) await page.locator('.review-view-mobilebar-files').tap()
}

async function selectFile(page: Page, path: string, mobile: boolean) {
  await openFiles(page, mobile)
  const item = page.locator(`.file-list-item[title="${path}"]`)
  if (!(await item.isVisible())) await page.getByRole('button', { name: /Boring/ }).click()
  await (mobile ? item.tap() : item.click())
  await expect(page.locator('.file-header-path')).toHaveText(path)
}

test('review a branch: important/boring, hover, Ask, flow, approve', async ({ page }, info) => {
  const fx = fixture(info)
  const mobile = isMobile(info)
  await page.goto(`/review?repo=${encodeURIComponent(fx.shop)}&base=main&head=factory/retry-charges&file=src/billing/charge.ts`)

  await expect(page.locator('.review-header-title')).toHaveText(/Retry failed charges/)
  await expect(page.locator('.file-header-path')).toHaveText('src/billing/charge.ts')
  await expect(page.locator('.file-header').getByText('Important')).toBeVisible()
  // The AI overview lands in the header.
  await expect(page.locator('.review-header-overview')).toHaveText(/Retries failed charges/)

  await openFiles(page, mobile)
  const important = page.locator('.file-list-section').first()
  await expect(important.locator('.file-list-item')).toHaveCount(5) // 4 by rule + payment.ts flagged by AI
  await expect(page.locator('.file-list-summary')).toHaveText(/updated \d+ files/)
  if (mobile) await page.locator('.review-view-scrim').click({ position: { x: 380, y: 400 } })

  const symbol = page.locator('.cm-symbol', { hasText: /^shouldRetry$/ }).first()
  await expect(symbol).toBeVisible()
  if (!mobile) {
    await symbol.hover()
    const card = page.locator('.symbol-hover-card')
    await expect(card).toBeVisible()
    await expect(card.locator('.symbol-hover-card-word')).toHaveText('does')
    await expect(card).toContainText('added by this change')
    await page.mouse.move(5, 5)
  }

  // Ask: click (or tap) a name; the panel opens on it with the input focused, and the name stays highlighted.
  await (mobile ? symbol.tap() : symbol.click())
  const ask = page.locator('.ask-panel')
  await expect(ask.locator('.ask-panel-symbol')).toHaveText('shouldRetry')
  await expect(ask.locator('.ask-panel-label')).toContainText('does') // label shown in the header for touch screens
  const input = ask.getByPlaceholder('Ask anything about shouldRetry')
  await expect(input).toBeFocused()
  await expect(page.locator('.cm-symbol-active', { hasText: 'shouldRetry' }).first()).toBeVisible()
  await input.fill('Why only 502, 503 and 504?')
  await input.press('Enter')
  await expect(ask.locator('.ask-panel-answer').first()).toContainText('retries')
  await expectNoSideScroll(page)
  await ask.getByRole('button', { name: 'Back to notes' }).click()
  // On a phone ✕ closes the sheet; notes open from the bar. The answer was saved as a review note.
  if (mobile) await page.getByRole('button', { name: 'Notes 1' }).tap()
  await expect(ask.getByText('Why only 502, 503 and 504?')).toBeInViewport()
  if (mobile) await ask.getByRole('button', { name: 'Close notes' }).tap()

  // Flow lives behind a switch inside the sidebar.
  await openFiles(page, mobile)
  await page.getByRole('tab', { name: /Flow/ }).click()
  await page.getByLabel('Question about how the code runs').fill('What runs when checkout is submitted?')
  await page.getByRole('button', { name: 'Trace' }).click()
  const steps = page.locator('.flow-panel-step')
  await expect(steps).toHaveCount(4)
  await expect(page.locator('.flow-panel-meta')).toHaveText('3 of 4 steps checked against the code')
  await expect(steps.nth(3)).toHaveClass(/flow-panel-step--bad/)
  await steps.nth(1).getByRole('button').click()
  await expect(page.locator('.file-header-path')).toHaveText('src/billing/charge.ts')
  // Choosing a step jumps to the code (and closes the drawer on a phone).
  await openFiles(page, mobile)
  await page.getByRole('tab', { name: /Files/ }).click()
  if (mobile) await page.locator('.review-view-scrim').click({ position: { x: 380, y: 400 } })

  // Approve is blocked until every important file is marked reviewed.
  const approve = page.getByRole('button', { name: 'Approve' })
  await expect(approve).toBeDisabled()
  for (const path of ['src/auth/session.ts', 'src/billing/charge.ts', 'src/billing/retry.ts', 'src/billing/stripe.ts', 'src/types/payment.ts']) {
    await selectFile(page, path, mobile)
    await page.locator('.file-header-reviewed input').check()
  }
  await expect(page.locator('.review-header-progress')).toHaveText('5 of 5 important files reviewed')
  await approve.click()
  await expect(page.locator('.review-header-decision')).toHaveText('Approved')
  await expectNoSideScroll(page)
})

test('review start page and recent list', async ({ page }, info) => {
  const fx = fixture(info)
  await page.goto('/review/new')
  await page.getByLabel('Repository path').fill(fx.shop)
  await page.getByLabel('Repository path').blur()
  await page.getByLabel('Branch to review').fill('factory/retry-charges')
  await page.getByRole('button', { name: 'Open review' }).click()
  await expect(page.locator('.review-header-title')).toHaveText(/Retry failed charges/)
  await expectNoSideScroll(page)
})
