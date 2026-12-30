import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { PublicHome } from '../../services/api/modules/homePage'

/** Find or make one <meta>/<link> in <head>, remembering what it held so leaving the home page puts it back. */
function headTag(selector: string, make: () => HTMLElement): { el: HTMLElement; restore: () => void } {
  let el = document.head.querySelector<HTMLElement>(selector)
  if (el) {
    const before = el.outerHTML
    const old = el
    return { el, restore: () => { const tmp = document.createElement('div'); tmp.innerHTML = before; old.replaceWith(tmp.firstChild as Node) } }
  }
  el = make(); document.head.appendChild(el)
  const added = el
  return { el, restore: () => added.remove() }
}
const meta = (attr: 'name' | 'property', key: string) => headTag(`meta[${attr}="${key}"]`, () => { const m = document.createElement('meta'); m.setAttribute(attr, key); return m })

/**
 * The home page's title, description, canonical, social card and the company card for search engines (HP-017, HP-018), in the
 * reader's language and from the one brand record. JSON-LD carries only facts from Admin > Home page and brand.
 */
export const HOME_LANGUAGES = ['en', 'hi', 'kn', 'ml', 'ta', 'te']

export function useHomeHead(home: PublicHome) {
  const { t, i18n } = useTranslation()
  const b = home.brand
  useEffect(() => {
    const title = t('home.meta.title'); const description = t('home.meta.description')
    const site = (b.website || window.location.origin).replace(/\/$/, '')
    const prevTitle = document.title
    const prevLang = document.documentElement.lang
    document.title = title
    document.documentElement.lang = i18n.language
    const tags = [
      [meta('name', 'description'), description], [meta('property', 'og:title'), title], [meta('property', 'og:description'), description],
      [meta('property', 'og:type'), 'website'], [meta('property', 'og:url'), `${site}/`], [meta('property', 'og:site_name'), b.name], [meta('property', 'og:image'), `${site}/icons/icon-512x512.png`],
      [meta('name', 'twitter:card'), 'summary'], [meta('name', 'twitter:title'), title], [meta('name', 'twitter:description'), description],
    ] as const
    for (const [tag, value] of tags) tag.el.setAttribute('content', value)
    // HP-017 / GR-06: one address per language (?lang=xx, read by i18n), each its own canonical, tied together with hreflang.
    const lang = (i18n.language || 'en').split('-')[0]
    const addressOf = (l: string) => `${site}/?lang=${l}`
    const canonical = headTag('link[rel="canonical"]', () => { const l = document.createElement('link'); l.rel = 'canonical'; return l })
    canonical.el.setAttribute('href', HOME_LANGUAGES.includes(lang) && lang !== 'en' ? addressOf(lang) : `${site}/`)
    document.head.querySelectorAll('link[data-hp-hreflang]').forEach(n => n.remove())
    const alternates = [...HOME_LANGUAGES.map(l => [l, addressOf(l)]), ['x-default', `${site}/`]].map(([hreflang, href]) => {
      const l = document.createElement('link'); l.rel = 'alternate'; l.hreflang = hreflang; l.href = href; l.setAttribute('data-hp-hreflang', '')
      document.head.appendChild(l); return l
    })

    const org: Record<string, unknown> = {
      '@type': 'Organization', '@id': `${site}/#organization`, name: b.name, url: `${site}/`, logo: `${site}/icons/icon-512x512.png`,
      ...(b.legalName ? { legalName: b.legalName } : {}),
      ...(b.email ? { email: b.email } : {}),
      ...(b.phone ? { telephone: b.phone } : {}),
      ...(b.city || b.state ? { address: { '@type': 'PostalAddress', ...(b.address ? { streetAddress: b.address } : {}), ...(b.city ? { addressLocality: b.city } : {}), ...(b.state ? { addressRegion: b.state } : {}), addressCountry: 'IN' } } : {}),
      ...(b.gstin ? { taxID: b.gstin } : {}),
      ...(b.cin ? { identifier: { '@type': 'PropertyValue', propertyID: 'CIN', value: b.cin } } : {}),
      ...(Object.values(b.social).filter(Boolean).length ? { sameAs: Object.values(b.social).filter(Boolean) } : {}),
    }
    const ld = document.createElement('script')
    ld.type = 'application/ld+json'; ld.id = 'hp-jsonld'
    ld.text = JSON.stringify({ '@context': 'https://schema.org', '@graph': [org, { '@type': 'WebSite', '@id': `${site}/#website`, url: `${site}/`, name: b.name, inLanguage: ['en', 'hi', 'kn', 'ml', 'ta', 'te'], publisher: { '@id': `${site}/#organization` } }] })
    document.getElementById('hp-jsonld')?.remove()
    document.head.appendChild(ld)
    return () => {
      document.title = prevTitle
      document.documentElement.lang = prevLang
      for (const [tag] of tags) tag.restore()
      canonical.restore(); ld.remove(); alternates.forEach(l => l.remove())
    }
  }, [t, i18n.language, b])
}
