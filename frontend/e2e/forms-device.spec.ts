import { test, expect, type Page } from '@playwright/test'
import { settleServiceWorker } from './fixtures'

/**
 * FORMS ON A PHONE (FRM-021, harness H18). Runs on the Android Chrome and iPhone Safari projects (and desktop Chrome).
 *
 * A person who presses Create account or Sign In with something missing must SEE, without scrolling or guessing:
 * every bad field marked, the first one in view above where the keyboard would cover it, and the page not zoomed.
 */

/** Is the first bad field in the upper part of the visible screen (so a phone keyboard would not hide it)? */
async function firstFieldAboveKeyboard(page: Page, selector: string) {
  await expect(page.locator(selector)).toBeFocused()
  await expect.poll(async () => {
    const box = await page.locator(selector).boundingBox()
    const h = await page.evaluate(() => window.visualViewport?.height ?? window.innerHeight)
    return !!box && box.y >= 0 && box.y + box.height <= h * 0.65
  }, { timeout: 5_000 }).toBe(true)
}

/** A "new version is ready" bar can sit over the bottom of a phone screen; a person taps Later, so the test does too. */
async function dismissUpdateBar(page: Page) {
  const later = page.locator('.pwa-update-banner button', { hasText: 'Later' })
  if (await later.isVisible().catch(() => false)) await later.click()
}

async function notZoomed(page: Page) {
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1)
}

test.describe('Forms on a phone @critical', () => {
  test('register: pressing Create account empty marks every field and shows the first above the keyboard', async ({ page }) => {
    await page.goto('/register')
    await settleServiceWorker(page)
    await dismissUpdateBar(page)
    await page.click('.register-submit')
    for (const id of ['#reg-firstName', '#reg-lastName', '#reg-email', '#reg-phone', '#reg-password', '#reg-confirmPassword', '#reg-terms']) {
      await expect(page.locator(id)).toHaveAttribute('aria-invalid', 'true')
    }
    expect(await page.locator('.ff-error').count()).toBeGreaterThanOrEqual(7)
    await expect(page.locator('.ff-summary')).toBeVisible()
    await firstFieldAboveKeyboard(page, '#reg-firstName')
    await notZoomed(page)
  })

  test('register: inputs are at least 16px on a touch screen, so iOS never zooms in', async ({ page }) => {
    await page.goto('/register')
    await settleServiceWorker(page)
    const coarse = await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches)
    test.skip(!coarse, 'the 16px floor applies to touch screens only')
    for (const id of ['#reg-firstName', '#reg-email', '#reg-phone', '#reg-password']) {
      const px = await page.locator(id).evaluate(el => parseFloat(getComputedStyle(el).fontSize))
      expect(px, `${id} font size`).toBeGreaterThanOrEqual(16)
    }
  })

  test('login: pressing Sign In empty says what to enter in each box', async ({ page }) => {
    await page.goto('/login')
    await settleServiceWorker(page)
    await dismissUpdateBar(page)
    await page.click('.login-submit')
    await expect(page.locator('#login-email')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('#login-password')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('.ff-error')).toHaveCount(2)
    await firstFieldAboveKeyboard(page, '#login-email')
    await notZoomed(page)
  })
})
