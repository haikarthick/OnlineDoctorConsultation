import { test, expect } from '@playwright/test'
import { USERS } from './constants'
import { settleServiceWorker } from './fixtures'

/**
 * AUTH E2E TESTS
 * Covers: Login, logout, registration, invalid credentials, session persistence
 */

test.describe('Authentication - Login', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login')
    await settleServiceWorker(page)
  })

  test('should display login form with email and password fields', async ({ page }) => {
    await expect(page.locator('#login-email')).toBeVisible()
    await expect(page.locator('#login-password')).toBeVisible()
    await expect(page.locator('.login-submit')).toBeVisible()
  })

  test('should show error for empty submission', async ({ page }) => {
    await page.click('.login-submit')
    // Both boxes are marked and each says what to enter; focus goes to the first.
    await expect(page.locator('#login-email')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('#login-password')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('#login-email')).toBeFocused()
  })

  test('should show error for invalid credentials', async ({ page }) => {
    await page.fill('#login-email', 'wrong@email.com')
    await page.fill('#login-password', 'WrongPassword')
    await page.click('.login-submit')
    // Wait for error message
    await expect(page.locator('.message.error, [role="alert"], [role="status"]').first()).toBeVisible({ timeout: 10_000 })
  })

  // Test login for each role
  for (const [key, user] of Object.entries(USERS)) {
    // Only test one user per role to keep suite fast
    if (!['admin', 'vet1', 'petOwner1', 'farmer1'].includes(key)) continue

    test(`should login as ${user.role} (${key})`, async ({ page }) => {
      await page.fill('#login-email', user.email)
      await page.fill('#login-password', user.password)
      await page.click('.login-submit')
      await page.waitForURL('**/dashboard', { timeout: 15_000 })
      // Verify we're on dashboard
      await expect(page).toHaveURL(/\/dashboard/)
      // Verify auth token was stored
      const token = await page.evaluate(() => localStorage.getItem('authToken'))
      expect(token).toBeTruthy()
    })
  }

  test('should redirect authenticated user away from login page', async ({ page }) => {
    // Login first
    await page.fill('#login-email', USERS.petOwner1.email)
    await page.fill('#login-password', USERS.petOwner1.password)
    await page.click('.login-submit')
    await page.waitForURL('**/dashboard')
    // Try navigating back to login
    await page.goto('/login')
    await settleServiceWorker(page)
    // Should redirect to dashboard
    await expect(page).toHaveURL(/\/dashboard/)
  })
})

test.describe('Authentication - Logout', () => {
  test('should logout and redirect to login/home', async ({ page }) => {
    // Login
    await page.goto('/login')
    await settleServiceWorker(page)
    await page.fill('#login-email', USERS.petOwner1.email)
    await page.fill('#login-password', USERS.petOwner1.password)
    await page.click('.login-submit')
    await page.waitForURL('**/dashboard')

    // Find and click logout button
    const logoutBtn = page.locator('button:has-text("Logout"), button:has-text("Sign Out"), .logout-btn, [aria-label="Logout"]')
    if (await logoutBtn.count() > 0) {
      await logoutBtn.first().click()
      // Should redirect away from dashboard
      await page.waitForURL(/\/(login|$)/, { timeout: 10_000 })
      // Token should be cleared
      const token = await page.evaluate(() => localStorage.getItem('authToken'))
      expect(token).toBeFalsy()
    }
  })
})

test.describe('Authentication - Registration', () => {
  test('should display registration form with all fields', async ({ page }) => {
    await page.goto('/register')
    await settleServiceWorker(page)
    await expect(page.locator('#reg-firstName')).toBeVisible()
    await expect(page.locator('#reg-lastName')).toBeVisible()
    await expect(page.locator('#reg-email')).toBeVisible()
    await expect(page.locator('#reg-phone')).toBeVisible()
    await expect(page.locator('#reg-password')).toBeVisible()
    await expect(page.locator('#reg-confirmPassword')).toBeVisible()
    // Role selector should be visible
    await expect(page.locator('.role-selector, [role="radiogroup"]')).toBeVisible()
  })

  test('should show role options: pet_owner, farmer, veterinarian', async ({ page }) => {
    await page.goto('/register')
    await settleServiceWorker(page)
    // The radios are visually hidden; the person sees and taps the role CARD (a label that wraps the radio).
    for (const role of ['pet_owner', 'farmer', 'veterinarian']) {
      await expect(page.locator(`label.role-option:has(input[name="role"][value="${role}"])`)).toBeVisible()
    }
  })

  test('should validate password mismatch', async ({ page }) => {
    await page.goto('/register')
    await settleServiceWorker(page)
    await page.fill('#reg-firstName', 'Test')
    await page.fill('#reg-lastName', 'User')
    await page.fill('#reg-email', `test-${Date.now()}@e2e-test.com`)
    await page.fill('#reg-phone', '+1234567890')
    await page.fill('#reg-password', 'TestPass123')
    await page.fill('#reg-confirmPassword', 'DifferentPass')
    await page.check('input[type="checkbox"]')
    await page.click('.register-submit')
    // The sentence sits on the confirm-password field itself, and that field is marked and focused.
    await expect(page.locator('#reg-confirmPassword')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('.ff-error').filter({ hasText: /two passwords are different/i })).toBeVisible({ timeout: 5_000 })
    await expect(page).toHaveURL(/\/register/)
  })

  test('should explain the password rules when the password is too weak', async ({ page }) => {
    await page.goto('/register')
    await settleServiceWorker(page)
    await page.fill('#reg-firstName', 'Test')
    await page.fill('#reg-lastName', 'User')
    await page.fill('#reg-email', `test-${Date.now()}@e2e-test.com`)
    await page.fill('#reg-phone', '+1234567890')
    await page.fill('#reg-password', '12345')
    await page.fill('#reg-confirmPassword', '12345')
    await page.check('input[type="checkbox"]')
    await page.click('.register-submit')
    await expect(page.locator('#reg-password')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('.ff-error').filter({ hasText: /does not meet every rule/i })).toBeVisible({ timeout: 5_000 })
    await expect(page.locator('.ff-pw')).toContainText(/at least 8 characters/i)
    await expect(page).toHaveURL(/\/register/)
  })

  test('create account is never a dead button: with the terms unticked it says what is missing', async ({ page }) => {
    await page.goto('/register')
    await settleServiceWorker(page)
    await expect(page.locator('.register-submit')).toBeEnabled()
    await page.click('.register-submit')
    await expect(page.locator('#reg-firstName')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('#reg-terms')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('.ff-summary')).toBeVisible()
    await expect(page).toHaveURL(/\/register/)
  })
})

test.describe('Authentication - Public Routes', () => {
  test('home page loads for unauthenticated user', async ({ page }) => {
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    // Should show home page content (not redirect to login)
    await expect(page).toHaveURL(/^\/$|\/$/  )
  })

  test('home page: one heading, real links, no invented numbers, works at phone width', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    await expect(page.locator('h1')).toHaveCount(1)
    await expect(page.locator('a[href="/register?role=farmer"]').first()).toBeVisible()
    await expect(page.locator('a[href="/verify"]').first()).toBeAttached()
    const body = await page.textContent('body')
    expect(body).not.toMatch(/50K\+|2M\+|3,000\+|4\.9★|HIPAA/)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  })

  test('home page at desktop width: every link opens a real page, and the language switch changes the page', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    await expect(page.locator('h1')).toHaveCount(1)
    const enTitle = await page.locator('h1').textContent()
    // every address on the home, header to footer, opens a page (a sign-in page for a member area), never "no such page"
    const hrefs = await page.$$eval('a[href^="/"]', as => [...new Set(as.map(a => a.getAttribute('href') || ''))].filter(h => h && !h.startsWith('/#')))
    expect(hrefs.length).toBeGreaterThan(10)
    for (const href of hrefs) {
      await page.goto(href.split('#')[0])
      await page.waitForLoadState('domcontentloaded')
      await expect(page.locator('.route-problem'), `the home link ${href} opens "no such page"`).toHaveCount(0)
    }
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    await page.locator('select').first().selectOption('hi')
    await expect(page.locator('html')).toHaveAttribute('lang', 'hi')
    await expect(page.locator('h1')).not.toHaveText(enTitle || '')
    await page.locator('select').first().selectOption('en')
  })

  // HP-021: the home page is fast and still on a mid-range phone over 4G - largest content under 2.5 s, layout shift under 0.1
  // (Core Web Vitals "good"), measured in Chromium with the network and CPU slowed the way Lighthouse's mobile run does.
  test('home page speed on a phone over 4G: LCP under 2.5 s, CLS under 0.1 @critical', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'the speed numbers come from Chromium')
    await page.setViewportSize({ width: 390, height: 844 })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 })
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    await page.addInitScript(() => {
      const w = window as unknown as { __lcp: number; __cls: number }
      w.__lcp = 0; w.__cls = 0
      new PerformanceObserver(list => { for (const e of list.getEntries()) w.__lcp = Math.max(w.__lcp, e.startTime) }).observe({ type: 'largest-contentful-paint', buffered: true })
      new PerformanceObserver(list => { for (const e of list.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) if (!e.hadRecentInput) w.__cls += e.value }).observe({ type: 'layout-shift', buffered: true })
    })
    await page.goto('/', { waitUntil: 'load' })
    // The HTML first paint (scripts/home-snapshot.cjs) must hand over to the live page: read the numbers only after it has,
    // so a late, larger live hero or a jump at the hand-over is counted.
    await expect(page.locator('#home-first-paint')).toHaveCount(0, { timeout: 30000 })
    await expect(page.locator('#hp-hero-title')).toBeVisible()
    await expect(page.locator('h1')).toHaveCount(1)
    await page.waitForTimeout(1500) // let late shifts (fonts, the live home data) happen before reading
    const { lcp, cls } = await page.evaluate(() => { const w = window as unknown as { __lcp: number; __cls: number }; return { lcp: w.__lcp, cls: w.__cls } })
    console.log(`[HP-021] home LCP ${Math.round(lcp)} ms, CLS ${cls.toFixed(3)}`)
    expect(lcp, 'largest content painted within 2.5 s').toBeGreaterThan(0)
    expect(lcp, 'largest content painted within 2.5 s').toBeLessThan(2500)
    expect(cls, 'layout shift under 0.1').toBeLessThan(0.1)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    // The first paint belongs to the home page only: another address never shows it, not even for a moment.
    await page.goto('/login', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('#home-first-paint')).toHaveCount(0)
  })

  test('public marketplace browse loads without login', async ({ page }) => {
    await page.goto('/browse-marketplace')
    await page.waitForLoadState('domcontentloaded')
    const content = await page.textContent('body')
    expect(content!.length).toBeGreaterThan(0)
    // Should NOT redirect to login
    await expect(page).toHaveURL(/\/browse-marketplace/)
  })

  test('unauthenticated user is redirected from protected routes', async ({ page }) => {
    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/login/)
  })
})
