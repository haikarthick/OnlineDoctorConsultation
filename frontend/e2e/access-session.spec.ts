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

        // a change that is not allowed is explained before the tap: in view mode the change button is disabled and says why
        // (design section 4, viewOnlyLock), and points at the banner's read-only sentence; a write that still reaches the server is refused in the banner
        await tab.goto('/settings')
        await expect(banner).toBeVisible()
        if (mode === 'view') {
          const save = tab.getByRole('button', { name: 'Save Changes' }).first()
          await expect(save).toBeDisabled()
          await expect(save).toHaveAttribute('title', /only viewing this account/)
          await expect(save).toHaveAttribute('aria-describedby', 'access-view-only-reason')
          await expect(tab.locator('#access-view-only-reason')).toContainText(/read only/)
          expect(await fits(tab), 'the page scrolls sideways in view mode').toBe(true)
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

/**
 * VPR-226: the screen cases of the 40-item list in docs/modules/account-archive-design.md section 8 that only a browser can show
 * (items 1-5, 25, 32, 33, 34). The 500 closed accounts and the admin with a 40-character first name are made by runtime-verify
 * PHASE 7 (ACCESS_FIXTURES), because only the database can make them quickly. A check marked "APP GAP" is a behaviour the design asks
 * for and the app does not have yet: it fails on purpose and is never loosened to get green (H11).
 */
type Fixtures = { admin: Account & { firstName: string }; bulkTag: string; bulkCount: number; long80: string; kannada: string }
const fixtures: Fixtures | null = (() => { try { return JSON.parse(process.env.ACCESS_FIXTURES || 'null') } catch { return null } })()
type AccessData = { token: string; session: { id: string; mode: 'view' | 'act'; expiresAt: string; person: { id: string; firstName: string; lastName: string; role: string; language?: string | null }; admin: { firstName: string } } }

let phoneSeq = Number(String(Date.now()).slice(-8))
async function call(baseURL: string, method: string, path: string, token?: string, data?: unknown) {
  const api = await pwRequest.newContext({ baseURL })
  const res = await api.fetch(`/api/v1${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, data })
  const body = await res.json().catch(() => null)
  await api.dispose()
  return { status: res.status(), body }
}

async function newPerson(baseURL: string, tag: string, firstName = 'Kavya', lastName = 'Casesperson', role = 'pet_owner') {
  const email = `access.case.${tag}.${Date.now()}@example.com`
  const reg = await call(baseURL, 'POST', '/auth/register', undefined, {
    firstName, lastName, email, phone: `7${String(phoneSeq++).padStart(9, '0')}`, password: 'Password1', confirmPassword: 'Password1', role, acceptTerms: true,
  })
  expect(reg.body?.success, `registering ${email}: ${JSON.stringify(reg.body).slice(0, 200)}`).toBe(true)
  const s = await signIn(baseURL, email, 'Password1')
  return { email, id: (s.user as { id: string }).id, token: s.token }
}

async function startAccess(baseURL: string, adminToken: string, personId: string, mode: 'view' | 'act') {
  const r = await call(baseURL, 'POST', '/admin/access/start', adminToken, { personId, mode, category: 'asked_by_phone', reason: 'The person phoned support and asked for help', password: 'Password1' })
  expect(r.status, `starting ${mode} as: ${JSON.stringify(r.body).slice(0, 200)}`).toBe(200)
  return r.body.data as AccessData
}

/** The tab exactly as AccessEnter leaves it: the admin's own sign-in in localStorage, the access token and its info in THIS tab's sessionStorage. */
async function accessTab(context: BrowserContext, adminSession: { token: string; user: unknown }, d: AccessData) {
  const info = {
    sessionId: d.session.id, mode: d.session.mode, expiresAt: d.session.expiresAt, adminFirstName: d.session.admin.firstName,
    person: { id: d.session.person.id, firstName: d.session.person.firstName, lastName: d.session.person.lastName, role: d.session.person.role, language: d.session.person.language },
  }
  await context.addInitScript(({ adminToken, adminUser, token, info }) => {
    try {
      localStorage.setItem('authToken', adminToken); localStorage.setItem('authUser', JSON.stringify(adminUser))
      if (!sessionStorage.getItem('e2eAccessSeeded')) {
        sessionStorage.setItem('accessToken', token); sessionStorage.setItem('accessInfo', JSON.stringify(info)); sessionStorage.setItem('e2eAccessSeeded', '1')
      }
    } catch { /* storage unavailable */ }
  }, { adminToken: adminSession.token, adminUser: adminSession.user, token: d.token, info })
}

test.describe('support opens an account: the section 8 screen cases @critical @access', () => {
  test.skip(!admin, 'no admin account was prepared (runs inside the runtime gate only)')

  for (const vp of [{ name: 'phone', width: 390, height: 844 }, { name: 'desktop', width: 1280, height: 800 }]) {
    test(`cases 1-5 on a ${vp.name}: the Accounts list with none, one and 500 closed accounts, an 80-character name and a Kannada name`, async ({ browser, baseURL }) => {
      expect(fixtures, 'runtime-verify PHASE 7 did not hand over ACCESS_FIXTURES (500 closed accounts), so the closed-account list cannot be tested').toBeTruthy()
      test.setTimeout(3 * 60_000)
      const adminSession = await signIn(baseURL!, admin!.email, admin!.password)
      const one = await newPerson(baseURL!, `closedone${vp.name}`)
      const arch = await call(baseURL!, 'POST', `/admin/users/${one.id}/archive`, adminSession.token, { reason: 'Closed for the list test' })
      expect(arch.status, JSON.stringify(arch.body).slice(0, 200)).toBe(200)

      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } })
      await asPerson(context, adminSession)
      const page = await context.newPage()
      await page.goto('/admin/users')
      await page.getByLabel('Account status').selectOption('archived')
      const search = page.getByPlaceholder('Search users...')
      const rowsOf = page.locator('table.data-table tbody tr')

      // 1: no closed account matches - the empty list says so in words
      await search.fill(`nobody${Date.now()}`)
      await expect(page.locator('.empty-state')).toContainText('No users found')
      await expect(page.locator('body')).not.toContainText('userManagement.')
      expect(await fits(page), 'case 1: the empty list scrolls sideways').toBe(true)

      // 2: one closed account - status, reason, when and by whom, and the Restore button that opens the dialog with the reason
      await search.fill(one.email)
      await expect(rowsOf).toHaveCount(1)
      const row = rowsOf.first()
      await expect(row).toContainText('Archived')
      await expect(row).toContainText('Closed for the list test')
      await expect(row).toContainText(/Closed .+ by Sweep/)
      await row.getByRole('button', { name: /Restore/ }).click()
      await expect(page.getByText('Closed because: Closed for the list test')).toBeVisible()
      await page.locator('.modal').getByRole('button', { name: 'Cancel' }).click()
      expect(await fits(page), 'case 2: the list with one closed account scrolls sideways').toBe(true)

      // 3: 500 closed accounts - the list loads quickly, fits, and says how many there are and how to reach them all
      const t0 = Date.now()
      await search.fill(fixtures!.bulkTag)
      await expect(rowsOf.first()).toContainText(fixtures!.bulkTag)
      expect(Date.now() - t0, 'case 3: 500 closed accounts take too long to list').toBeLessThan(5000)
      expect(await fits(page), 'case 3: the list of 500 closed accounts scrolls sideways').toBe(true)
      await expect.soft(page.getByText(`${fixtures!.bulkCount} total users`), 'case 3 APP GAP: the list of 500 closed accounts must say 500 (UserManagement.tsx:466 counts only the 20 rows on the screen)').toBeVisible()
      await expect.soft(page.getByRole('button', { name: /load more|show more|next/i }).first(), 'case 3 APP GAP: no way to reach closed accounts after the first 20 (UserManagement.tsx:292 asks for one page, UsersSearchAndTable.tsx has no paging)').toBeVisible()

      // 4: an 80-character name with no spaces stays inside the screen
      await search.fill(fixtures!.long80)
      await expect(rowsOf).toHaveCount(1)
      await expect(rowsOf.first()).toContainText(fixtures!.long80)
      expect(await fits(page), 'case 4: an 80-character name makes the page scroll sideways').toBe(true)

      // 5: a name in Kannada script is shown as written
      await search.fill(fixtures!.kannada)
      await expect(rowsOf).toHaveCount(1)
      await expect(rowsOf.first()).toContainText(fixtures!.kannada)
      expect(await fits(page), 'case 5: a Kannada name makes the page scroll sideways').toBe(true)
      await context.close()
    })
  }

  test('case 25 on a phone: the session runs out while a form is open - the admin is told in words and the typing stays on screen', async ({ browser, baseURL }) => {
    const adminSession = await signIn(baseURL!, admin!.email, admin!.password)
    const person = await newPerson(baseURL!, 'case25')
    const d = await startAccess(baseURL!, adminSession.token, person.id, 'act')
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    await accessTab(context, adminSession, d)
    const page = await context.newPage()
    await page.goto('/settings')
    await expect(page.locator('.access-banner')).toContainText(/is acting as/)
    const first = page.locator('input[name="firstName"]')
    await first.fill('Typedbeforeend')
    // the session ends on the server while the form is open; the server answers exactly as at the 30-minute end (AU_ACCESS_ENDED)
    const ended = await call(baseURL!, 'POST', `/admin/access/sessions/${d.session.id}/end`, adminSession.token, {})
    expect(ended.status).toBe(200)
    await page.getByRole('button', { name: 'Save Changes' }).first().click()
    await page.waitForTimeout(2000)
    await expect.soft(page.getByText(/session (has )?ended/i).first(), 'case 25 APP GAP: the ended session is not explained on the screen (services/api/core.ts:58-61 sends the tab to /admin/users at once)').toBeVisible()
    await expect.soft(page, 'case 25 APP GAP: the screen with the typed form was left (services/api/core.ts:60 backToAdmin)').toHaveURL(/\/settings/)
    if (/\/settings/.test(page.url())) await expect.soft(first, 'case 25: the typed name was lost').toHaveValue('Typedbeforeend')
    await expect(page.locator('body')).not.toContainText(/status code|AU_ACCESS_ENDED|\b401\b/)
    await context.close()
  })

  test('case 32 on a phone: the banner with a 60-character person name and a 40-character admin name fits, wraps, and End now stays reachable', async ({ browser, baseURL }) => {
    expect(fixtures, 'runtime-verify PHASE 7 did not hand over ACCESS_FIXTURES (the admin with a 40-character name)').toBeTruthy()
    const longFirst = 'Meenakshisundaramvenkataraman'
    const longLast = 'Chandrasekharanpillairamaswamy'
    const fullName = `${longFirst} ${longLast}`
    expect(fullName.length).toBe(60)
    expect(fixtures!.admin.firstName.length).toBe(40)
    const adminSession = await signIn(baseURL!, fixtures!.admin.email, fixtures!.admin.password)
    const person = await newPerson(baseURL!, 'case32', longFirst, longLast)
    const d = await startAccess(baseURL!, adminSession.token, person.id, 'view')
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
    await accessTab(context, adminSession, d)
    const page = await context.newPage()
    await page.goto('/dashboard')
    const banner = page.locator('.access-banner')
    await expect(banner).toContainText(`Admin ${fixtures!.admin.firstName} is viewing ${fullName}'s account`)
    expect(await fits(page), 'case 32: the banner with long names makes the page scroll sideways').toBe(true)
    const box = await banner.boundingBox()
    expect(box && box.x >= 0 && box.x + box.width <= 391, `case 32: the banner leaves the screen: ${JSON.stringify(box)}`).toBe(true)
    expect(box!.height, 'case 32: the banner covers too much of the phone screen').toBeLessThan(844 * 0.4)
    const clipped = await page.locator('.access-banner__text').evaluate(el => el.scrollWidth > el.clientWidth + 1)
    expect(clipped, 'case 32: the banner text is cut off instead of wrapping').toBe(false)
    const end = banner.getByRole('button', { name: 'End now' })
    const eb = await end.boundingBox()
    expect(eb && eb.x >= 0 && eb.x + eb.width <= 391 && eb.height >= 24, `case 32: End now is off screen or too small to tap: ${JSON.stringify(eb)}`).toBe(true)
    const pushed = parseFloat(await page.evaluate(() => document.documentElement.style.getPropertyValue('--access-banner-h')))
    expect(Math.abs(pushed - box!.height), `case 32: the page is pushed down by ${pushed}px, the banner is ${box!.height}px high`).toBeLessThan(2)
    await end.click()
    await page.waitForURL(/\/admin\/users/)
    await context.close()
  })

  test('case 33 on a phone: the banner is on every screen of the person in all six languages', async ({ browser, baseURL }) => {
    test.setTimeout(10 * 60_000)
    const adminSession = await signIn(baseURL!, admin!.email, admin!.password)
    const person = await newPerson(baseURL!, 'case33')
    const d = await startAccess(baseURL!, adminSession.token, person.id, 'view')
    const routes = ['/dashboard', '/animals', '/consultations', '/medical-records', '/find-doctor', '/marketplace', '/notifications', '/settings']
    const missing: string[] = []
    for (const lang of LANGS) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
      await accessTab(context, adminSession, d)
      await context.addInitScript(l => { try { localStorage.setItem('vetcare_language', l) } catch { /* storage unavailable */ } }, lang)
      const page = await context.newPage()
      for (const route of routes) {
        await page.goto(route)
        const banner = page.locator('.access-banner')
        const shown = await banner.waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false)
        if (!shown) { missing.push(`${lang} ${route}: no banner (at ${new URL(page.url()).pathname})`); continue }
        const text = await banner.innerText()
        if (!/is viewing Kavya Casesperson/.test(text)) missing.push(`${lang} ${route}: banner says '${text.slice(0, 80)}'`)
        if (!(await fits(page))) missing.push(`${lang} ${route}: scrolls sideways`)
        if (/accountAccess\.|userManagement\./.test(await page.locator('body').innerText())) missing.push(`${lang} ${route}: raw translation key on screen`)
      }
      await context.close()
    }
    await call(baseURL!, 'POST', `/admin/access/sessions/${d.session.id}/end`, adminSession.token, {})
    expect(missing, `case 33: ${missing.join('; ')}`).toEqual([])
  })

  test('case 34 on a phone: in view mode every change button is disabled with the reason, and none is dead', async ({ browser, baseURL }) => {
    test.setTimeout(6 * 60_000)
    const adminSession = await signIn(baseURL!, admin!.email, admin!.password)
    const person = await newPerson(baseURL!, 'case34')
    const pet = await call(baseURL!, 'POST', '/animals', person.token, { name: 'Viewmodedog', species: 'Dog', gender: 'male' })
    expect(pet.status, JSON.stringify(pet.body).slice(0, 200)).toBeLessThan(300)
    const d = await startAccess(baseURL!, adminSession.token, person.id, 'view')
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })
    await accessTab(context, adminSession, d)
    const page = await context.newPage()
    const CHANGE = /save|add|update|submit|delete|remove|send|request|book|upload|change|close|edit|create|new/i
    const dead: string[] = []
    const notDisabled: string[] = []
    for (const screen of ['/settings', '/animals']) {
      await page.goto(screen)
      await expect(page.locator('.access-banner')).toBeVisible()
      await page.waitForTimeout(800)
      const names = (await page.locator('#main-content button:visible').allInnerTexts()).map(t => t.trim()).filter(t => t && CHANGE.test(t))
      for (const name of [...new Set(names)].slice(0, 12)) {
        await page.goto(screen)
        await expect(page.locator('.access-banner')).toBeVisible()
        const btn = page.locator('#main-content button:visible', { hasText: name }).first()
        if (!(await btn.count())) continue
        const reason = `${(await btn.getAttribute('title')) || ''} ${(await btn.getAttribute('aria-describedby')) ? 'described' : ''}`.trim()
        if (await btn.isDisabled()) { if (!reason) notDisabled.push(`${screen} '${name}' is disabled with no reason`); continue }
        notDisabled.push(`${screen} '${name}'`)
        const before = page.url()
        await btn.click()
        const reacted = await Promise.race([
          page.locator('.access-banner__refused').waitFor({ state: 'visible', timeout: 3000 }).then(() => true),
          page.locator('[role="dialog"]:visible, .modal-overlay:visible, #main-content [role="alert"]:visible, #main-content [aria-invalid="true"]').first().waitFor({ state: 'visible', timeout: 3000 }).then(() => true),
          page.waitForURL(u => u.toString() !== before, { timeout: 3000 }).then(() => true),
        ].map(p => p.catch(() => false))).then(async first => first || (await page.locator('.access-banner__refused').isVisible()) || page.url() !== before)
        if (!reacted) dead.push(`${screen} '${name}'`)
      }
    }
    await call(baseURL!, 'POST', `/admin/access/sessions/${d.session.id}/end`, adminSession.token, {})
    expect(dead, `case 34: buttons that do nothing in view mode: ${dead.join('; ')}`).toEqual([])
    expect.soft(notDisabled, `case 34 APP GAP: change buttons that stay tappable in view mode instead of disabled with the reason (no shared useAccessMode hook; the design section 4 asks for it): ${notDisabled.join('; ')}`).toEqual([])
  })
})
