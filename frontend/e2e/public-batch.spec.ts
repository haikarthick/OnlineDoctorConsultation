import { test, expect } from '@playwright/test'

/** The page a buyer opens from a QR code (TRC-018): readable on a phone and a desktop, with no sideways scrolling. */
for (const [device, width] of [['phone', 360], ['desktop', 1440]] as const) {
  test(`@critical public batch page on a ${device}: an unknown code is answered in words`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/b/000000000000000000000000')
    await expect(page.locator('body')).not.toContainText('404')
    await expect(page.locator('body')).not.toContainText('publicBatch.')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}
