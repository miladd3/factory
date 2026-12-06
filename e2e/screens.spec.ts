// Screenshot tour of every page, for looking at the design. Opt-in: SHOTS=1 npx playwright test e2e/screens.spec.ts
import { test, expect } from '@playwright/test'
import { fixture } from './fixture.ts'

test.skip(!process.env.SHOTS, 'set SHOTS=1 to take screenshots')

test('screenshot tour', async ({ page }, info) => {
  const fx = fixture(info)
  const dir = process.env.SHOTS_DIR ?? 'test-results/shots'
  const shot = (name: string) => page.screenshot({ path: `${dir}/${info.project.name}-${name}.png`, fullPage: true })
  const repo = await page.request.post('/api/repos', { data: { path: fx.pipe } }).then((r) => r.json())
  await page.request.patch(`/api/repos/${repo.id}`, { data: { github: fx.slug } })
  for (const title of ['Retry failed charges on 502', 'Add idempotency keys']) {
    await page.request.post('/api/tasks', { data: { repoId: repo.id, title, start: true } })
  }
  await page.request.post('/api/tasks', { data: { repoId: repo.id, title: 'Clean up the README' } })
  await page.goto('/')
  await page.getByLabel('Repository').selectOption({ label: repo.name })
  await expect(page.getByText('Spec to approve').first()).toBeVisible()
  await shot('home')
  await page.goto('/board')
  await expect(page.getByText('Spec to approve').first()).toBeVisible()
  await shot('board')
  await page.getByRole('link', { name: /Retry failed charges on 502/ }).click()
  await expect(page.getByRole('button', { name: 'Approve spec' })).toBeVisible()
  await shot('task-spec')
  await page.getByRole('button', { name: 'Approve spec' }).click()
  await expect(page.getByRole('link', { name: 'Open review' })).toBeVisible({ timeout: 30_000 })
  await shot('task-review')
  await page.goto(`/review?repo=${encodeURIComponent(fx.shop)}&base=main&head=factory/retry-charges&file=src/billing/charge.ts`)
  await expect(page.locator('.review-header-overview')).toBeVisible()
  await shot('review')
  await page.locator('.cm-symbol', { hasText: /^shouldRetry$/ }).first().click()
  await expect(page.locator('.ask-panel-symbol')).toBeVisible()
  await page.waitForTimeout(400)
  await shot('review-ask')
  await page.goto(`/repos/${repo.id}/settings`)
  await expect(page.getByLabel('Max parallel runs')).toBeVisible()
  await shot('settings')
  await page.goto('/review/new')
  await shot('review-start')
})
