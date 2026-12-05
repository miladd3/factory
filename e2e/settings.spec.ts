// M3: factory.yaml editable from the UI (form and raw YAML), at both sizes.
import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expectNoSideScroll, fixture } from './fixture.ts'

test('edit factory.yaml with the form and as YAML', async ({ page }, info) => {
  const fx = fixture(info)
  const repo = await page.request.post('/api/repos', { data: { path: fx.shop } }).then((r) => r.json())
  await page.goto(`/repos/${repo.id}/settings`)
  await expect(page.getByLabel('Max parallel runs')).toBeVisible()
  await expectNoSideScroll(page)

  await page.getByLabel('Max parallel runs').fill('3')
  await page.getByLabel('Code review').selectOption('all')
  await page.getByRole('button', { name: 'Add command' }).click()
  await page.getByLabel(/Command \d/).last().fill('npm test')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await expect(page.getByText('Changed, not committed')).toBeVisible()
  const text = readFileSync(join(fx.shop, 'factory.yaml'), 'utf8')
  expect(text).toMatch(/max_parallel_runs: 3/)
  expect(text).toMatch(/code_review: all/)
  expect(text).toMatch(/# AI may raise a boring file to important/) // comments kept

  await page.getByRole('tab', { name: 'YAML' }).click()
  const yaml = page.getByRole('textbox', { name: 'YAML' })
  await expect(yaml).toHaveValue(/max_parallel_runs: 3/)
  await yaml.fill('gates:\n  code_review: sometimes\n')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText(/gates.code_review/).first()).toBeVisible()
  expect(readFileSync(join(fx.shop, 'factory.yaml'), 'utf8')).toMatch(/max_parallel_runs: 3/)
  await expectNoSideScroll(page)
})
