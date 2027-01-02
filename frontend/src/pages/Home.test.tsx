import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import fs from 'node:fs'
import path from 'node:path'
import enHome from '../locales/en/modules/home.json'
import type { PublicHome } from '../services/api/modules/homePage'
import { FALLBACK_HOME } from '../components/home/homeContent'

/** Home page (home-page-ledger HP-010/011/014/019/020/024/026): true proof only, switch-gated sections, real links, one h1. */
const lookup = (key: string): unknown => key.split('.').reduce<any>((n, k) => (n == null ? n : n[k]), enHome)
const t = (key: string, opts?: Record<string, unknown>) => {
  const v = lookup(key)
  if (opts?.returnObjects) return v
  if (typeof v !== 'string') return key
  return v.replace(/\{\{(\w+)\}\}/g, (_, k) => String(opts?.[k] ?? ''))
}
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t, i18n: { language: 'en', changeLanguage: vi.fn() } }) }))

vi.mock('../i18n', () => ({ supportedLanguages: [{ code: 'en', nativeLabel: 'English' }, { code: 'ta', nativeLabel: 'தமிழ்' }] }))

const getPublicHome = vi.fn()
vi.mock('../services/api', () => ({ default: { getPublicHome: () => getPublicHome() } }))

import Home from './Home'

const ON = Object.fromEntries(Object.keys(FALLBACK_HOME.features).map(k => [k, true])) as PublicHome['features']
const LIVE: PublicHome = {
  brand: { ...FALLBACK_HOME.brand, legalName: 'Treasure Mount', city: 'Chennai', state: 'Tamil Nadu', address: 'Chennai, Tamil Nadu, India',
    cin: 'U46101TN2025OPC176006', gstin: '33AALCT5038P1ZS', email: 'contacttreasuremount@gmail.com', website: 'https://waytovet.com',
    social: { youtube: 'https://youtube.com/@waytovet' } },
  features: ON, stats: {}, testimonials: [],
}
const show = (h: PublicHome) => { getPublicHome.mockResolvedValue({ data: h }); return render(<MemoryRouter><Home /></MemoryRouter>) }

describe('public home page', () => {
  beforeEach(() => { getPublicHome.mockReset() })

  it('has one h1, landmarks and a skip link', async () => {
    const { container } = show(LIVE)
    await screen.findByText('CIN U46101TN2025OPC176006')
    expect(container.querySelectorAll('h1')).toHaveLength(1)
    expect(container.querySelector('header')).toBeTruthy()
    expect(container.querySelector('main#hp-main')).toBeTruthy()
    expect(container.querySelector('footer')).toBeTruthy()
    expect(screen.getByText(enHome.home.nav.skip).getAttribute('href')).toBe('#hp-main')
  })

  it('with no numbers from the server it shows true facts and not a single count', async () => {
    const { container } = show(LIVE)
    await screen.findByText('CIN U46101TN2025OPC176006')
    const proof = container.querySelector('.hp-proof')!
    expect(within(proof as HTMLElement).getByText(/Free to sign up/)).toBeTruthy()
    expect(proof.querySelector('dl')).toBeNull()
    expect(proof.textContent).not.toMatch(/\d{2,}/)
  })

  it('shows exactly the numbers the server sent, formatted', async () => {
    show({ ...LIVE, stats: { farms: 1250, listings: 40 } })
    expect(await screen.findByText('1,250')).toBeTruthy()
    expect(screen.getByText(enHome.home.proof.farms)).toBeTruthy()
    expect(screen.queryByText(enHome.home.proof.sellers)).toBeNull()
  })

  it('testimonials: hidden with none, shown with the person and place when published', async () => {
    const { unmount } = show(LIVE)
    await screen.findByText('CIN U46101TN2025OPC176006')
    expect(screen.queryByText(enHome.home.testimonials.title)).toBeNull()
    unmount()
    show({ ...LIVE, testimonials: [{ id: 'q1', quote: 'Milk records take me a minute now', personName: 'Lakshmi R.', personRole: 'Dairy farmer', place: 'Erode', language: 'en' }] })
    expect(await screen.findByText(enHome.home.testimonials.title)).toBeTruthy()
    expect(screen.getByText(/Milk records take me a minute now/)).toBeTruthy()
  })

  it('a switched-off module has no section and no directory entry', async () => {
    const { container } = show({ ...LIVE, features: { ...ON, grooming: false, publicPages: false } })
    await screen.findByText('CIN U46101TN2025OPC176006')
    expect(container.querySelector('#grooming')).toBeNull()
    expect(screen.queryByText(enHome.home.features.items.grooming)).toBeNull()
    expect(screen.queryByText(enHome.home.tools.vets.title)).toBeNull()
    expect(container.querySelector('a[href="/vets"]')).toBeNull()
  })

  it('the FAQ mentions grooming prices and clinic plans only while those parts are on', async () => {
    const faq0 = enHome.home.faq.items[0] as { a: string; grooming: string; practice: string }
    const { unmount } = show({ ...LIVE, features: { ...ON, grooming: false, practice: false } })
    await screen.findByText('CIN U46101TN2025OPC176006')
    expect(screen.getByText(faq0.a)).toBeTruthy()
    unmount()
    show({ ...LIVE, features: { ...ON, grooming: true, practice: true } })
    expect(await screen.findByText([faq0.a, faq0.grooming, faq0.practice].join(' '))).toBeTruthy()
  })

  it('bullets and directory entries never promise a module that is off or not really live', async () => {
    show({ ...LIVE, features: { ...ON, nutrition: false, practice: false, messaging: false, paymentsLive: false, farmRecords: false } })
    await screen.findByText('CIN U46101TN2025OPC176006')
    expect(screen.queryByText(enHome.home.personas.pet.points[4])).toBeNull()
    expect(screen.queryByText(enHome.home.personas.vet.points[3])).toBeNull()
    expect(screen.queryByText(enHome.home.personas.farm.points[0])).toBeNull()
    expect(screen.queryByText(enHome.home.features.items.remindersMsg)).toBeNull()
    expect(screen.queryByText(enHome.home.features.items.wallet)).toBeNull()
    expect(screen.queryByText(enHome.home.features.items.earnings)).toBeNull()
    expect(screen.getByText(enHome.home.features.items.reminders)).toBeTruthy()
    expect(screen.getByText(enHome.home.personas.pet.points[0])).toBeTruthy()
  })

  it('every door opens Register with the right role, and every link is a real address', async () => {
    const { container } = show(LIVE)
    await screen.findByText('CIN U46101TN2025OPC176006')
    const hrefs = [...container.querySelectorAll('a')].map(a => a.getAttribute('href'))
    for (const role of ['pet_owner', 'farmer', 'veterinarian', 'corporate_admin', 'groomer']) expect(hrefs).toContain(`/register?role=${role}`)
    for (const p of ['/vets', '/verify', '/browse-marketplace', '/policies/terms', '/policies/privacy', '/policies/refund_policy', '/policies/grievance_policy', '/login'])
      expect(hrefs).toContain(p)
    expect(hrefs.every(h => !!h && h !== '#')).toBe(true)
    // in-page anchors point at sections that exist
    for (const h of hrefs.filter(x => x!.startsWith('#'))) expect(container.querySelector(h!)).toBeTruthy()
  })

  it('company facts in the footer come from the brand record; with the answer unreadable none are invented', async () => {
    const { unmount } = show(LIVE)
    expect(await screen.findByText('GSTIN 33AALCT5038P1ZS')).toBeTruthy()
    expect(screen.getByText('YouTube').closest('a')!.getAttribute('href')).toBe('https://youtube.com/@waytovet')
    unmount()
    getPublicHome.mockRejectedValue(new Error('offline'))
    const { container } = render(<MemoryRouter><Home /></MemoryRouter>)
    await waitFor(() => expect(getPublicHome).toHaveBeenCalled())
    expect(container.textContent).not.toMatch(/CIN|GSTIN/)
    expect(container.querySelectorAll('h1')).toHaveLength(1)
  })

  it('puts a company card for search engines in the head, from the brand record only', async () => {
    show(LIVE)
    await screen.findByText('CIN U46101TN2025OPC176006')
    const ld = JSON.parse(document.getElementById('hp-jsonld')!.textContent!)
    const org = ld['@graph'].find((x: any) => x['@type'] === 'Organization')
    expect(org).toMatchObject({ name: 'waytovet', legalName: 'Treasure Mount', taxID: '33AALCT5038P1ZS', sameAs: ['https://youtube.com/@waytovet'] })
    expect(document.title).toBe(enHome.home.meta.title)
  })

  it('links the six language addresses with hreflang and an x-default (HP-017)', async () => {
    show(LIVE)
    await screen.findByText('CIN U46101TN2025OPC176006')
    const alts = [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="alternate"][hreflang]')].map(l => [l.hreflang, l.getAttribute('href')])
    expect(alts.map(a => a[0]).sort()).toEqual(['en', 'hi', 'kn', 'ml', 'ta', 'te', 'x-default'])
    expect(alts.find(a => a[0] === 'ta')![1]).toMatch(/\/\?lang=ta$/)
    expect(alts.find(a => a[0] === 'x-default')![1]).toMatch(/\/$/)
  })
})

describe('home content is honest and points at real screens (HP-012, HP-026, HP-028)', () => {
  const app = fs.readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8')
  const routes = new Set([...app.matchAll(/path="([^"]+)"/g)].map(m => m[1]))

  it('every advertised capability and door opens a route that exists', async () => {
    const { FEATURE_GROUPS, PERSONAS } = await import('../components/home/homeContent')
    const targets = [...FEATURE_GROUPS.flatMap(g => g.items.map(i => i.route)), ...PERSONAS.map(p => p.to.split('?')[0])]
    expect(targets.filter(r => !routes.has(r))).toEqual([])
  })

  it.each(['en', 'hi', 'kn', 'ml', 'ta', 'te'])('%s home text has no typed-in counts, ratings or claims the product cannot back', lang => {
    const text = JSON.stringify(JSON.parse(fs.readFileSync(path.resolve(__dirname, `../locales/${lang}/modules/home.json`), 'utf8')))
    expect(text).not.toMatch(/\d[\d,.]*\s*(\+|K\b|k\+|M\+|lakh|लाख|%)/)
    expect(text).not.toMatch(/★|⭐|\b4\.\d\b/)
    expect(text).not.toMatch(/HIPAA|end-to-end|24\/7|blockchain|AI disease prediction|trial/i)
  })

  it('Login and Register no longer claim invented customer counts', () => {
    for (const lang of ['en', 'hi', 'kn', 'ml', 'ta', 'te']) {
      const auth = fs.readFileSync(path.resolve(__dirname, `../locales/${lang}/modules/auth.json`), 'utf8')
      const common = fs.readFileSync(path.resolve(__dirname, `../locales/${lang}/modules/common.json`), 'utf8')
      expect(auth).not.toMatch(/3,000\+|500\+|3000\+/)
      expect(common).not.toMatch(/"trustBadge": "[^"]*\d+\+/)
    }
  })
})

describe('home as plain HTML for readers without JavaScript (HP-017)', () => {
  it('carries the heading, the doors and the persona points, and nothing behind a switch', async () => {
    const { createRequire } = await import('node:module')
    const { homeSnapshotHtml } = createRequire(import.meta.url)('../../scripts/home-snapshot.cjs')
    const html: string = homeSnapshotHtml(path.resolve(__dirname, '../..'))
    expect(html.startsWith('<noscript>')).toBe(true)
    expect(html).toContain(enHome.home.hero.title)
    expect(html).toContain('href="/vets"')
    expect(html).toContain('href="/browse-marketplace"')
    expect(html).not.toContain(enHome.home.personas.pet.points[4])   // feeding plan: behind the nutrition switch
    expect(html).not.toContain(enHome.home.personas.groom.title)     // grooming: behind its switch
    expect(html).not.toContain(enHome.home.faq.items[0].grooming)
    expect(html).not.toMatch(/<script/i)
  })
})

describe('home first paint from the HTML (HP-021)', () => {
  it('is the same header and hero, with the home CSS, and removes itself off the home page, signed in or in another language', async () => {
    const { createRequire } = await import('node:module')
    const { homeFirstPaintHtml } = createRequire(import.meta.url)('../../scripts/home-snapshot.cjs')
    const html: string = homeFirstPaintHtml(path.resolve(__dirname, '../..'))
    expect(html).toContain('id="home-first-paint" class="home-page"')
    expect(html).toContain('class="hp-hero"')
    expect(html).toContain(enHome.home.hero.title)
    expect(html).toContain('#home-first-paint~#root{')          // the app waits hidden in place: no jump at the hand-over
    expect(html).toMatch(/location\.pathname!=='\/'/)
    expect(html).toContain("localStorage.getItem('authToken')")
    expect(html).toContain("l!=='en'")
    expect(html).not.toContain('</style' + '>' + '</style')
  })
})

