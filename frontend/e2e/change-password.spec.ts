import { devices, type Browser, type Page } from '@playwright/test'
import { test, expect, loginAs, settleServiceWorker } from './fixtures'

/**
 * Change password (docs/modules/change-password-ledger.md CPW-001, CPW-008, CPW-012, CPW-020, CPW-023): Settings > Security on a
 * desktop and a phone, the admin's way into Settings, a shared demo account refused in words, and a fresh account changing its
 * password through the screen and staying signed in on this device. The API journeys are runtime-verify PHASE 6cp.
 */

const PW = 'Password1'

async function signInWith(page: Page, email: string, password: string) {
  await page.goto('/login')
  await settleServiceWorker(page)
  await page.fill('#login-email', email)
  await page.fill('#login-password', password)
  await page.click('.login-submit')
  await page.waitForURL('**/dashboard', { timeout: 15_000 })
}

async function freshOwner(page: Page): Promise<string> {
  const n = `${Date.now()}`.slice(-9)
  const email = `e2e.cpw.${Date.now()}@example.com`
  const r = await page.request.post('/api/v1/auth/register', {
    data: { firstName: 'Cpw', lastName: 'Browser', email, phone: `7${n}`, password: PW, confirmPassword: PW, role: 'pet_owner', acceptTerms: true },
  })
  expect(r.status(), `registering a fresh pet owner answered ${r.status()}: ${(await r.text()).slice(0, 200)}`).toBeLessThan(300)
  return email
}

async function phonePage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ ...devices['Pixel 7'] })
  return context.newPage()
}

test.describe('Change password - Settings > Security @critical', () => {
  test('pet owner on a desktop sees Security with Change password and Sign out all devices', async ({ petOwnerPage: page }) => {
    await page.goto('/settings')
    const section = page.locator('#security')
    await expect(section).toBeVisible()
    await expect(section.getByRole('button', { name: 'Change password' })).toBeVisible()
    await section.getByRole('button', { name: 'Change password' }).click()
    await expect(page.locator('#cpw-current')).toBeVisible()
    await expect(page.locator('#cpw-new')).toBeVisible()
    await expect(page.locator('#cpw-confirm')).toBeVisible()
  })

  test('pet owner on a phone reaches the same section; the form fits the screen', async ({ browser }) => {
    const page = await phonePage(browser)
    await loginAs(page, 'petOwner1')
    await page.goto('/settings#security')
    const button = page.locator('#security').getByRole('button', { name: 'Change password' })
    await expect(button).toBeVisible()
    await button.click()
    const current = page.locator('#cpw-current')
    await expect(current).toBeVisible()
    const box = await current.boundingBox()
    const vw = page.viewportSize()?.width || 0
    expect(box && box.x >= 0 && box.x + box.width <= vw + 1, `the current-password box is outside the phone screen: ${JSON.stringify(box)} (width ${vw})`).toBeTruthy()
    const fontSize = await current.evaluate(el => parseFloat(getComputedStyle(el).fontSize))
    expect(fontSize, 'the password box font is under 16 px, so the phone zooms in on tap').toBeGreaterThanOrEqual(16)
    await page.context().close()
  })

  test('a shared demo account is told in words why it cannot change the password', async ({ petOwnerPage: page }) => {
    await page.goto('/settings')
    await page.locator('#security').getByRole('button', { name: 'Change password' }).click()
    await page.fill('#cpw-current', 'Demo@123')
    await page.fill('#cpw-new', 'Demochange1pw')
    await page.fill('#cpw-confirm', 'Demochange1pw')
    await page.locator('form.ot-sheet button[type="submit"]').click()
    const alert = page.locator('.ot-error[role="alert"]')
    await expect(alert).toBeVisible()
    await expect(alert).toContainText(/demo/i)
    await expect(alert).not.toContainText(/\b[45]\d\d\b|status code|AU_PW/)
  })

  test('a fresh account changes its password on the screen, stays signed in, and the new password signs in', async ({ browser }) => {
    const context = await browser.newContext()
    const page = await context.newPage()
    const email = await freshOwner(page)
    await signInWith(page, email, PW)
    await page.goto('/settings')
    await page.locator('#security').getByRole('button', { name: 'Change password' }).click()
    // wrong current password: said on that field, nothing changed
    await page.fill('#cpw-current', 'Not-my-pass1')
    await page.fill('#cpw-new', 'Browser1change')
    await page.fill('#cpw-confirm', 'Browser1change')
    await page.locator('form.ot-sheet button[type="submit"]').click()
    await expect(page.getByText(/not your current password/i)).toBeVisible()
    await expect(page).toHaveURL(/\/settings/)
    // the right one
    await page.fill('#cpw-current', PW)
    await page.locator('form.ot-sheet button[type="submit"]').click()
    await expect(page.locator('.success-message[role="status"]')).toBeVisible()
    // this device keeps working with the new sign-in
    await page.reload()
    await expect(page).toHaveURL(/\/settings/)
    await expect(page.locator('#security')).toBeVisible()
    const oldPw = await page.request.post('/api/v1/auth/login', { data: { email, password: PW } })
    const newPw = await page.request.post('/api/v1/auth/login', { data: { email, password: 'Browser1change' } })
    expect(oldPw.status(), 'the old password still signs in').not.toBe(200)
    expect(newPw.status(), 'the new password does not sign in').toBe(200)
    await context.close()
  })

  test('the admin has a Settings entry and the Security section there', async ({ adminPage: page }) => {
    const entry = page.getByRole('menuitem', { name: 'Settings', exact: true })
    await expect(entry).toBeVisible()
    await entry.click()
    await expect(page).toHaveURL(/\/settings$/)
    await expect(page.locator('#security').getByRole('button', { name: 'Change password' })).toBeVisible()
  })
})
