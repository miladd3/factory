// M2 + M3 through the UI: board → spec gate → implement → verify → review → PR → merge, plus limit pause and a question.
import { test, expect, type Page } from '@playwright/test'
import { expectNoSideScroll, expectTapTargets, fixture, isMobile, type Fixture } from './fixture.ts'

async function addRepoAndPick(page: Page, fx: Fixture) {
  await page.goto('/')
  const repos = await page.request.get('/api/repos').then((r) => r.json())
  let repo = repos.find((r: any) => r.path === fx.pipe)
  if (!repo) {
    repo = await page.request.post('/api/repos', { data: { path: fx.pipe } }).then((r) => r.json())
    await page.request.patch(`/api/repos/${repo.id}`, { data: { github: fx.slug } })
    await page.reload()
  }
  await page.getByLabel('Repository').selectOption({ label: repo.name })
}

async function createTask(page: Page, title: string) {
  await page.getByLabel('New task').fill(title)
  await page.getByRole('button', { name: 'Create and start' }).click()
  await page.getByRole('link', { name: new RegExp(title.replace(/[[\]]/g, '\\$&')) }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText(title)
}

test('task from board to merged PR', async ({ page }, info) => {
  const fx = fixture(info)
  await addRepoAndPick(page, fx)
  await expectNoSideScroll(page)
  await createTask(page, `Add billing feature ${info.project.name}`)

  // Gate 1: spec with touch map.
  await expect(page.getByRole('button', { name: 'Approve spec' })).toBeVisible()
  await expect(page.getByText('src/billing/feature.ts', { exact: true }).first()).toBeVisible()
  await expectNoSideScroll(page)
  if (isMobile(info)) await expectTapTargets(page, 'main button:visible')
  await page.getByRole('button', { name: 'Approve spec' }).click()

  // Implement + verify run by themselves; then gate 2.
  const open = page.getByRole('link', { name: 'Open review' })
  await expect(open).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('test -f src/billing/feature.ts', { exact: true }).first()).toBeVisible()
  await open.click()
  await expect(page.locator('.file-header-path')).toHaveText('src/billing/feature.ts')
  await page.locator('.file-header-reviewed input').check()
  await page.getByRole('button', { name: 'Approve' }).click()

  // Back on the task: PR opened on (fake) GitHub, gate 3.
  await expect(page).toHaveURL(/\/tasks\/\d+/)
  await expect(page.getByRole('link', { name: /PR #|#\d+/ }).first()).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Merge', exact: true }).click()
  await expect(page.getByText('Done', { exact: true }).first()).toBeVisible()
  await expectNoSideScroll(page)
})

test('plan limit pause is shown, then the run resumes by itself', async ({ page }, info) => {
  const fx = fixture(info)
  await addRepoAndPick(page, fx)
  await createTask(page, `Limited [fake:limit] ${info.project.name}`)
  await page.getByRole('button', { name: 'Approve spec' }).click()
  await expect(page.getByText(/Paused for the plan limit until/)).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.usage-meter-paused')).toBeVisible()
  await expectNoSideScroll(page)
  await expect(page.getByRole('link', { name: 'Open review' })).toBeVisible({ timeout: 30_000 })
})

test('agent question: blocked, answered, continues', async ({ page }, info) => {
  const fx = fixture(info)
  await addRepoAndPick(page, fx)
  await createTask(page, `Ask first [fake:question] ${info.project.name}`)
  await page.getByRole('button', { name: 'Approve spec' }).click()
  await expect(page.getByText('Should refunds also be retried?').first()).toBeVisible({ timeout: 20_000 })
  await page.getByLabel('Your answer').fill('No, only charges.')
  await page.getByRole('button', { name: 'Send answer' }).click()
  await expect(page.getByRole('link', { name: 'Open review' })).toBeVisible({ timeout: 30_000 })
})
