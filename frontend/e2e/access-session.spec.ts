import { test, expect, request as pwRequest, type BrowserContext, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * EN-16 in a real browser (VPR-223, 224, 226, 231): an admin opens a person's account from the Users screen, sees the banner on a phone and on a
 * desktop, is told in words when something is refused, ends the session, and the person finds the visit in Settings in every language.
 * Needs the prepared admin account (SWEEP_ACCOUNTS), so it runs inside the runtime gate.
 */
type Account = { role: string; email: string; password: string }
const prepared: Account[] = (() => { try { return JSON.parse(process.env.SWEEP_ACCOUNTS || '[]') } catch { return [] } })()
const admin = prepared.find(a => a.role === 'admin')
const LANGS = ['en', 'hi', 'kn', 'ml', 'ta', 'te'] as const
const words = (lang: string) => JSON.parse(readFileSync(join(process.cwd(), 'src', 'locales', lang, 'modules', 'accountAccess.json'), 'utf8')).accountAccess

async function signIn(baseURL: string, email: string, password: string) {
  const api = await pwRequest.newContext({ baseURL })
  const body = await (await api.post('/api/v1/auth/login', { data: { email, password } })).json()
  await api.dispose()
  expect(body?.data?.token, `sign in as ${email}: ${JSON.stringify(body).slice(0, 200)}`).toBeTruthy()
  const u = body.data.user
  return { token: body.data.token as string, user: u.roles?.length ? u : { ...u, roles: [u.role] } }
}

const asPerson = (context: BrowserContext, s: { token: string; user: unknown }) => context.addInitScript(({ token, user }) => {
  try { localStorage.setItem('authToken', token); localStorage.setItem('authUser', JSON.stringify(user)) } catch { /* storage unavailable */ }
}, s)

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)

test.describe('support opens an account @critical @access', () => {
  test.skip(!admin, 'no admin account was prepared (runs inside the runtime gate only)')
  const email = `access.person.${Date.now()}@example.com`

  test.beforeAll(async ({ baseURL }) => {
    const api = await pwRequest.newContext({ baseURL })
    const reg = await api.post('/api/v1/auth/register', {
      data: { firstName: 'Meenakshi', lastName: 'Accessperson', email, phone: `8${String(Date.now()).slice(-9)}`, password: 'Password1', confirmPassword: 'Password1', role: 'pet_owner', acceptTerms: true },
    })
    expect((await reg.json())?.success).toBe(true)
    await api.dispose()
  })

  for (const vp of [{ name: 'phone', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 800 }]) {
    for (const mode of ['view', 'act'] as const) {
      test(`${mode} as, on a ${vp.name}: banner, refusal in words, End now`, async ({ browser, baseURL }) => {
        const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } })
        await asPerson(context, await signIn(baseURL!, admin!.email, admin!.password))
        const page = await context.newPage()
        await page.goto('/admin/users')
        await page.getByPlaceholder('Search users...').fill(email)
        await page.keyboard.press('Enter')
        const row = page.locator('tr', { hasText: email })
        await expect(row).toBeVisible()
        await row.getByRole('button', { name: mode === 'view' ? /View as/ : /Act as/ }).click()
        const start = page.getByRole('button', { name: mode === 'view' ? /Start viewing/ : /Start acting/ })

        // an empty form says what is missing instead of doing nothing
        await start.click()
        await expect(page.locator('#access-category')).toBeVisible()
        await expect(page.getByLabel(/Reason \(at least/)).toHaveAttribute('aria-invalid', 'true')

        await page.getByLabel(/Reason \(at least/).fill('The person phoned support and asked for help')
        await page.getByLabel(/Your own password/).fill(admin!.password)
        const [tab] = await Promise.all([context.waitForEvent('page'), start.click()])
        await tab.waitForURL(/\/dashboard/)
        const banner = tab.locator('.access-banner')
        await expect(banner).toContainText(mode === 'view' ? /is viewing Meenakshi Accessperson/ : /is acting as Meenakshi Accessperson/)
        expect(await fits(tab), 'the page with the banner scrolls sideways').toBe(true)

        // a change that is not allowed is explained in the banner: any write in view mode, a password or money act in act mode
        await tab.goto('/settings')
        await expect(banner).toBeVisible()
        if (mode === 'view') {
          await tab.getByRole('button', { name: 'Save Changes' }).first().click()
          await expect(tab.locator('.access-banner__refused')).toContainText(/Not saved: you are only viewing/)
          expect(await fits(tab), 'the refusal makes the page scroll sideways').toBe(true)
        }

        await banner.getByRole('button', { name: 'End now' }).click()
        await tab.waitForURL(/\/admin\/users/)
        await expect(tab.locator('.access-banner')).toHaveCount(0)
        await context.close()
      })
    }
  }

  test('the person reads the visits in their own language', async ({ browser, baseURL }) => {
    const session = await signIn(baseURL!, email, 'Password1')
    for (const lang of LANGS) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
      await asPerson(context, session)
      await context.addInitScript(l => { try { localStorage.setItem('vetcare_language', l) } catch { /* storage unavailable */ } }, lang)
      const page = await context.newPage()
      await page.goto('/settings')
      const w = words(lang)
      await expect(page.getByText(w.title), lang).toBeVisible()
      await expect(page.getByText(new RegExp(w.mode.act)).first(), lang).toBeVisible()
      await expect(page.locator('body')).not.toContainText('accountAccess.')
      expect(await fits(page), `${lang}: scrolls sideways`).toBe(true)
      await context.close()
    }
  })
})
