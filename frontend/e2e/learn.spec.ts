import { test, expect, Page } from '@playwright/test'
import { loginAs } from './fixtures'

/**
 * Learn (docs/modules/learn.md, ledger docs/modules/blog-ledger.md BLG-001/002/182): the reading pages open signed out, the desk and
 * saved list open for a farmer, the admin page for the admin - on a phone and a desktop, with no raw translation keys, no error
 * codes and no sideways scrolling. The server-side rules are proven in runtime-verify PHASE 6lrn.
 */
const clean = async (page: Page, width: number) => {
  await expect(page).not.toHaveURL(/\/login/)
  await expect(page.locator('h1').first()).toBeVisible()
  const body = page.locator('body')
  await expect(body).not.toContainText(/learn\.[a-zA-Z]+\.[a-zA-Z]/) // a raw translation key
  await expect(body).not.toContainText(/Request failed|status code|Error \d{3}/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
}

for (const [device, width] of [['phone', 390], ['desktop', 1440]] as const) {
  test.describe(`Learn on a ${device} @critical @learn`, () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize({ width, height: 860 }) })

    test('the reading pages open signed out', async ({ page }) => {
      for (const path of ['/learn', '/learn/search', '/learn/archive']) {
        await page.goto(path)
        await page.waitForLoadState('domcontentloaded')
        await clean(page, width)
      }
    })

    test('a farmer opens the writing desk and the saved list', async ({ page }) => {
      await loginAs(page, 'farmer1')
      await page.goto('/learn/desk')
      await clean(page, width)
      await page.goto('/learn/saved')
      await clean(page, width)
    })

    test('the admin opens Learn management', async ({ page }) => {
      await loginAs(page, 'admin')
      await page.goto('/admin/learn')
      await clean(page, width)
    })
  })
}
