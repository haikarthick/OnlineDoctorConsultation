import { test, expect, request as pwRequest, BrowserContext, Page } from '@playwright/test'

/**
 * OPEN MILK / EGG HOLD ON THE SCREEN (@critical @openhold) - runs inside runtime-verify PHASE 7.
 * ──────────────────────────────────────────────────────────────────────────────────────────────
 * runtime-verify PHASE 6wp builds the farm (owner, farm vet, a vet whose appointment ended), the weekly reminder note and two
 * prescriptions marked "not for animals giving milk or eggs for people" whose last dose is 9 days ago, and hands them over as
 * HOLD_FIXTURES. Without them (a plain `playwright test` against a dev server) the whole file skips.
 *
 *  - HP-048: the farm owner taps the "Still held" reminder and the "Withdrawal" notice on Notifications: both open Daily records,
 *    never the Wallet; no placeholder date (9999) is shown.
 *  - HP-050: the farm vet's Prescriptions list says "held until cleared", offers "Clear the hold", the sheet has the vet's own name
 *    filled in, and after confirming the line says "cleared on" and the button is gone. A vet whose appointment ended sees no Clear
 *    button and is told in words that the farm owner can clear it in Daily records.
 *  - HP-052: Herd medical > Add medical record: typing a medicine shows the note that it holds back nothing, linking the farmer to
 *    Daily records and the vet to Write a prescription.
 */

interface Account { email: string; password: string; name?: string }
interface Fixtures {
  farmer: Account; farmVet: Account; bookedVet: Account; farmName: string; reminderTitle: string; herdName: string
  readyRx: { id: string; medicine: string }; endedRx: { id: string; medicine: string }
}
const FX: Fixtures | null = (() => { try { return JSON.parse(process.env.HOLD_FIXTURES || 'null') } catch { return null } })()

async function signIn(baseURL: string, a: Account) {
  const api = await pwRequest.newContext({ baseURL })
  const body = await (await api.post('/api/v1/auth/login', { data: { email: a.email, password: a.password } })).json()
  await api.dispose()
  expect(body?.data?.token, `sign in as ${a.email}: ${JSON.stringify(body).slice(0, 200)}`).toBeTruthy()
  const u = body.data.user
  return { token: body.data.token as string, user: u.roles?.length ? u : { ...u, roles: [u.role] } }
}
const asPerson = (context: BrowserContext, s: { token: string; user: unknown }) => context.addInitScript(({ token, user }) => {
  try { localStorage.setItem('authToken', token); localStorage.setItem('authUser', JSON.stringify(user)); localStorage.setItem('i18nextLng', 'en') } catch { /* storage unavailable */ }
}, s)
const noRawErrors = async (page: Page) => {
  // head counts and quantities are numbers too (a 500-bird batch): only a code said as an error counts
  const text = await page.locator('body').innerText()
  expect(text, 'a raw HTTP code or placeholder date is on the screen').not.toMatch(/Request failed|status code|\b(error|code|status)\W{0,3}(400|401|403|404|409|500)\b|\b(400|401|403|404|409|500) (Bad Request|Unauthorized|Forbidden|Not Found|Conflict|Internal)|9999/i)
}

test.describe('open milk / egg hold on the screen @critical @openhold', () => {
  test.skip(!FX, 'no HOLD_FIXTURES (runs inside the runtime gate only)')

  test('HP-048 the farm owner taps the open-hold reminder and the withdrawal notice: both open Daily records', async ({ browser, baseURL }) => {
    const context = await browser.newContext()
    await asPerson(context, await signIn(baseURL!, FX!.farmer))
    const page = await context.newPage()
    for (const title of [FX!.reminderTitle, `Withdrawal: ${FX!.herdName}`]) {
      await page.goto('/notifications')
      const row = page.locator('button.notification-row', { hasText: title }).first()
      await expect(row, `the notification "${title}" is not on the farm owner's Notifications screen`).toBeVisible({ timeout: 20_000 })
      await noRawErrors(page)
      await row.click()
      await expect(page, `tapping "${title}" did not open Daily records`).toHaveURL(/\/farm-records(\?|$)/, { timeout: 15_000 })
      expect(page.url()).not.toMatch(/\/wallet/)
    }
    await context.close()
  })

  test('HP-050 the farm vet sees "held until cleared" on their Prescriptions list and clears it with their own name', async ({ browser, baseURL }) => {
    const context = await browser.newContext()
    await asPerson(context, await signIn(baseURL!, FX!.farmVet))
    const page = await context.newPage()
    await page.goto('/prescriptions')
    const card = page.locator('.card', { hasText: FX!.readyRx.medicine }).first()
    await expect(card, 'the marked prescription is not on the farm vet\'s list').toBeVisible({ timeout: 20_000 })
    await expect(card.getByTestId('rx-milk-open')).toContainText('held until cleared')
    await noRawErrors(page)
    await card.getByTestId('rx-clear-milk-hold').click()
    const confirm = page.getByTestId('clear-milk-hold-confirm')
    await expect(confirm).toBeVisible()
    const vetName = page.locator('label.wd-field', { hasText: 'Vet who advised' }).locator('input')
    await expect(vetName, 'the vet\'s own name is not filled in on the clear sheet').toHaveValue(FX!.farmVet.name || '')
    await confirm.click()
    await expect(confirm).toBeHidden({ timeout: 15_000 })
    await expect(card.getByTestId('rx-milk-open')).toContainText('cleared on', { timeout: 15_000 })
    await expect(card.getByTestId('rx-clear-milk-hold')).toHaveCount(0)
    await noRawErrors(page)
    await context.close()
  })

  test('HP-050 a vet whose appointment ended is told in words that the farm owner can clear it', async ({ browser, baseURL }) => {
    const context = await browser.newContext()
    await asPerson(context, await signIn(baseURL!, FX!.bookedVet))
    const page = await context.newPage()
    await page.goto('/prescriptions')
    const card = page.locator('.card', { hasText: FX!.endedRx.medicine }).first()
    await expect(card, 'the ended vet\'s marked prescription is not on their list').toBeVisible({ timeout: 20_000 })
    // audit 2026-12-31: the list asks the same access question as the clear route, so no button that is always refused
    await expect(card.getByTestId('rx-clear-milk-hold')).toHaveCount(0)
    const alert = card.getByTestId('rx-clear-no-access')
    await expect(alert).toHaveText('Your access to this farm has ended, so you cannot clear this hold here. The farm owner can clear it on your word in Daily records.', { timeout: 15_000 })
    await noRawErrors(page)
    await context.close()
  })

  for (const who of ['farmer', 'farmVet'] as const) {
    test(`HP-052 the ${who} typing a medicine on a herd medical record is told it holds back nothing, with the one place to record it`, async ({ browser, baseURL }) => {
      const context = await browser.newContext()
      await asPerson(context, await signIn(baseURL!, FX![who]))
      const page = await context.newPage()
      await page.goto('/herd-medical')
      const farm = page.locator('.enterprise-selector select')
      await expect(farm).toBeVisible({ timeout: 20_000 })
      await farm.selectOption({ label: FX!.farmName })
      await page.getByRole('button', { name: 'Add Medical Record' }).click()
      const meds = page.getByPlaceholder('e.g. Penicillin 500mg')
      await expect(meds).toBeVisible()
      await expect(page.getByTestId('herd-med-notes-only')).toHaveCount(0)
      await meds.fill('Oxytetracycline LA')
      const note = page.getByTestId('herd-med-notes-only')
      await expect(note).toContainText('they do not hold back milk, eggs or meat')
      if (who === 'farmer') await expect(note.getByRole('link', { name: 'Record it in Daily records' })).toHaveAttribute('href', '/farm-records')
      else await expect(note.getByRole('link', { name: 'Write a prescription' })).toHaveAttribute('href', /\/doctor\/prescriptions\/new\?/)
      await noRawErrors(page)
      await context.close()
    })
  }
})
