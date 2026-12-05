import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, type TestInfo } from '@playwright/test'

export interface Fixture { shop: string; pipe: string; slug: string }

export function fixture(info: TestInfo): Fixture {
  const all = JSON.parse(readFileSync(join(import.meta.dirname, '.fixture.json'), 'utf8'))
  return all[info.project.name]
}

export const isMobile = (info: TestInfo) => info.project.name === 'mobile'

/** FRONTEND.md §7: no sideways page scroll. */
export async function expectNoSideScroll(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
}

/** Tap targets at least 36px tall (FRONTEND.md §7), for visible buttons inside a region. */
export async function expectTapTargets(page: Page, selector = 'button:visible, a.base-button:visible') {
  const small = await page.locator(selector).evaluateAll((els) =>
    els.map((e) => ({ text: (e.textContent ?? '').trim().slice(0, 30), h: e.getBoundingClientRect().height })).filter((x) => x.h > 0 && x.h < 35.5))
  expect(small, `tap targets under 36px: ${JSON.stringify(small)}`).toEqual([])
}
